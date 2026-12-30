import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { Database } from "./database.ts";
import { migrate } from "./database.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";
import { ConflictError, LeaseLostError, advance, claim, find, history, paymentsAllocatedBy, postpone, register, renew, type NewTransfer } from "./transfers.ts";

const LEASE_MS = 60_000;

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE schedule_runs, transfers, transfer_events, quotes, allocations`);

const payout = (): NewTransfer => ({
  direction: "out",
  speed: "standard",
  sourceDomain: 27,
  destinationDomain: 6,
  sourceTx: randomUUID(),
  sourceValidUntil: null,
  vault: "vault",
  recipient: "recipient",
  invoice: null,
  amount: 1_000_000n,
});

test("recording the same burn twice keeps one transfer", async () => {
  const input = payout();
  const [first, second] = await Promise.all([register(sql, input), register(sql, input)]);
  assert.equal(first.id, second.id);
  assert.equal((await history(sql, first.id)).length, 1);
});

test("the same burn cannot be re-recorded with other terms", async () => {
  const input = payout();
  await register(sql, input);
  await assert.rejects(register(sql, { ...input, amount: 2n }), ConflictError);
  await assert.rejects(register(sql, { ...input, recipient: "someone else" }), ConflictError);
});

test("one transaction that pays two invoices gets a transfer for each, both with its hash", async () => {
  // #given a batched burn into two invoices' addresses
  const batch = randomUUID();
  const into = (recipient: string): NewTransfer => ({ ...payout(), direction: "in", sourceDomain: 6, destinationDomain: 27, sourceTx: batch, recipient, invoice: Buffer.from(recipient), amount: 1n });

  // #when both payments are reported, one of them twice
  const first = await register(sql, into("one"));
  const second = await register(sql, into("two"));
  const again = await register(sql, into("two"));

  // #then each invoice has its own, once, and both name the transaction
  assert.deepEqual([first.id === second.id, second.id === again.id, first.sourceTx, second.sourceTx], [false, true, batch, batch]);
});

test("competing workers never hold the same transfer", async () => {
  await Promise.all(Array.from({ length: 5 }, () => register(sql, payout())));
  const claims = await Promise.all(Array.from({ length: 12 }, () => claim(sql, LEASE_MS)));
  const held = claims.filter((entry) => entry !== undefined).map(({ transfer }) => transfer.id);
  assert.equal(held.length, 5);
  assert.equal(new Set(held).size, 5);
});

test("an expired lease passes to another worker and shuts out the first", async () => {
  await register(sql, payout());
  const stalled = (await claim(sql, 0))!;
  await new Promise((resolve) => setTimeout(resolve, 5));
  const successor = (await claim(sql, LEASE_MS))!;
  assert.equal(successor.transfer.id, stalled.transfer.id);

  await assert.rejects(advance(sql, stalled, "ATTESTATION_PENDING"), LeaseLostError);
  await postpone(sql, stalled, 0, "late");
  await advance(sql, successor, "ATTESTATION_PENDING");
  assert.equal((await find(sql, successor.transfer.id))!.problem, null);
});

test("a renewed lease outlives its first term, a lost one cannot be renewed", async () => {
  await register(sql, payout());
  const held = (await claim(sql, 0))!;
  await renew(sql, held, LEASE_MS);
  assert.equal(await claim(sql, LEASE_MS), undefined);

  await renew(sql, held, 0);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const successor = (await claim(sql, 0))!;
  await renew(sql, held, LEASE_MS);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await claim(sql, LEASE_MS))!.transfer.id, successor.transfer.id);
});

test("a move and its history entry are written together", async () => {
  const { id } = await register(sql, payout());
  await advance(sql, (await claim(sql, LEASE_MS))!, "ATTESTATION_PENDING", {}, { ledger: 7 });
  const events = await history(sql, id);
  assert.deepEqual(events.map(({ from, to }) => [from, to]), [
    [null, "SOURCE_SUBMITTING"],
    ["SOURCE_SUBMITTING", "ATTESTATION_PENDING"],
  ]);
  assert.deepEqual(events[1]!.detail, { ledger: 7 });
});

test("refuses a move the state machine does not allow", async () => {
  await register(sql, payout());
  await assert.rejects(advance(sql, (await claim(sql, LEASE_MS))!, "RECONCILED"), /cannot move/);
});

test("a postponed transfer stays away until it is due", async () => {
  await register(sql, payout());
  await postpone(sql, (await claim(sql, LEASE_MS))!, 60_000, "rpc down");
  assert.equal(await claim(sql, LEASE_MS), undefined);
});

test("amounts beyond 64 bits survive the database", async () => {
  const amount = 2n ** 127n - 1n;
  const { id } = await register(sql, { ...payout(), amount });
  assert.equal((await find(sql, id))!.amount, amount);
});

test("migrations apply once", async () => {
  assert.deepEqual(await migrate(sql), []);
});

test("two payments swept by one allocation share one split instead of each counting it", async () => {
  // #given two payments into the same invoice, allocated by one transaction
  const invoice = new Uint8Array(32).fill(7);
  const income = (): NewTransfer => ({ ...payout(), direction: "in", sourceDomain: 6, destinationDomain: 27, invoice, amount: null });
  await register(sql, income());
  await register(sql, income());
  const split = { received: "20000000", repaid: "10000000", reserved: "2000000", released: "8000000" };

  // #when the worker reconciles both against that transaction
  for (let i = 0; i < 2; i += 1) {
    let held = (await claim(sql, LEASE_MS))!;
    for (const to of ["ATTESTATION_PENDING", "ATTESTED", "DELIVERY_CONFIRMED"] as const) held = await advance(sql, held, to);
    await advance(sql, held, "RECONCILED", { allocationTx: "allocate-once", allocation: split });
  }

  // #then the split is stored once, and both receipts can say it covered two payments
  const rows = await sql<{ received: string }[]>`SELECT received FROM allocations WHERE tx = 'allocate-once'`;
  assert.deepEqual(rows.map(({ received }) => received), ["20000000"]);
  assert.equal(await paymentsAllocatedBy(sql, "allocate-once"), 2);
});
