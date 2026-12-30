import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { saveEvents } from "./chain-activity.ts";
import type { Database } from "./database.ts";
import { createInvoice, type Invoice } from "./invoices.ts";
import { receivedInto } from "./received.ts";
import { saveSweep, settleSweep } from "./sweeps.ts";
import { advance, claim, postpone, register, type Claim } from "./transfers.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE schedule_runs, transfers, transfer_events, quotes, allocations, vault_events, invoices CASCADE`);

/** Half a 10 USDC invoice: the payer's burn in CCTP units, and the same money as an allocation reports it. */
const HALF = 5_000_000n;
const HALF_ON_STELLAR = HALF * 10n;

function invoice(): Promise<Invoice> {
  const id = randomUUID();
  return createInvoice(sql, { id, vault: "vault", invoice: Buffer.from(id.replaceAll("-", "").padEnd(64, "0"), "hex"), collection: `C${id}`, amount: 2n * HALF, title: "Design work", dueOn: null });
}

/** A payment the payer reported, proven delivered at `position` on the ledger, and still held by the worker. */
async function followed(paid: Invoice, position: bigint): Promise<Claim> {
  await register(sql, {
    direction: "in",
    speed: "fast",
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTx: randomUUID(),
    sourceValidUntil: null,
    vault: paid.vault,
    recipient: paid.collection,
    invoice: paid.invoice,
    amount: null,
  });
  let held = (await claim(sql, 60_000))!;
  for (const to of ["ATTESTATION_PENDING", "ATTESTED"] as const) held = await advance(sql, held, to);
  return advance(sql, held, "DELIVERY_CONFIRMED", { delivered: HALF, deliveredPosition: position });
}

async function swept(paid: Invoice, position: bigint, received = HALF_ON_STELLAR): Promise<string> {
  const tx = randomUUID();
  await saveSweep(sql, { tx, invoiceId: paid.id, validUntil: new Date() });
  await settleSweep(sql, tx, { received, repaid: 0n, reserved: 0n, released: received, position });
  return tx;
}

const split = { received: String(HALF_ON_STELLAR), repaid: "0", reserved: "0", released: String(HALF_ON_STELLAR) };

test("a payment the sweep picked up counts once when its burn is reported afterwards", async () => {
  // #given a mint the payer delivered themselves, already swept
  const paid = await invoice();
  await swept(paid, 200n);

  // #when the payer reports the burn and the worker proves the same delivery
  await followed(paid, 100n);

  // #then the invoice has received it once
  assert.equal(await receivedInto(sql, paid), HALF_ON_STELLAR);
});

test("a payment reported before the sweep that took it lands counts once", async () => {
  // #given a payment the worker followed to its delivery
  const paid = await invoice();
  await followed(paid, 100n);

  // #when a sweep sent earlier lands after that delivery
  await swept(paid, 200n);

  // #then the invoice has received it once
  assert.equal(await receivedInto(sql, paid), HALF_ON_STELLAR);
});

test("a payment credited to the sweep that took it counts once", async () => {
  // #given a swept payment whose burn was reported afterwards
  const paid = await invoice();
  const tx = await swept(paid, 200n);
  const held = await followed(paid, 100n);

  // #when the worker finds the sweep's allocation and settles the transfer against it
  await advance(sql, held, "RECONCILED", { allocationTx: tx, allocation: split, allocationPosition: 200n });

  // #then the invoice has received it once
  assert.equal(await receivedInto(sql, paid), HALF_ON_STELLAR);
});

test("a swept payment and a later one the worker followed both count", async () => {
  // #given a payment swept at 200
  const paid = await invoice();
  await swept(paid, 200n);

  // #when another is followed in and lands after the sweep
  await followed(paid, 300n);

  // #then the invoice has received both
  assert.equal(await receivedInto(sql, paid), 2n * HALF_ON_STELLAR);
});

test("a followed payment that was split and a later one that was swept both count", async () => {
  // #given a followed payment, split by its own allocation
  const paid = await invoice();
  const held = await followed(paid, 100n);
  await advance(sql, held, "RECONCILED", { allocationTx: "own split", allocation: split, allocationPosition: 150n });

  // #when a straight transfer is swept afterwards
  await swept(paid, 200n);

  // #then the invoice has received both
  assert.equal(await receivedInto(sql, paid), 2n * HALF_ON_STELLAR);
});

test("USDC sent straight to the address counts when a followed payment's allocation took it along", async () => {
  // #given a followed payment, and a straight transfer of as much that landed before its allocation
  const paid = await invoice();
  const held = await followed(paid, 100n);

  // #when the one allocation takes both
  await advance(sql, held, "RECONCILED", { allocationTx: "both", allocation: { ...split, received: String(2n * HALF_ON_STELLAR) }, allocationPosition: 150n });

  // #then the invoice has received both
  assert.equal(await receivedInto(sql, paid), 2n * HALF_ON_STELLAR);
});

test("an allocation somebody else sent, read from the vault's events, counts what it took", async () => {
  // #given USDC nobody reported at an invoice's address
  const paid = await invoice();

  // #when a stranger's allocation of it shows in the vault's events
  await saveEvents(
    sql,
    [{ id: "0000000000000819200-0000000004", vault: paid.vault, ledger: 1, txHash: "stranger", name: "allocated", topics: ["allocated", Buffer.from(paid.invoice).toString("hex")], data: split, at: new Date() }],
    { source: "events:vault", position: "1" },
  );

  // #then the invoice has received it
  assert.equal(await receivedInto(sql, paid), HALF_ON_STELLAR);
});

test("a payment nothing has split yet counts as soon as its delivery is proven", async () => {
  const paid = await invoice();
  await postpone(sql, await followed(paid, 100n), 0);
  assert.equal(await receivedInto(sql, paid), HALF_ON_STELLAR);
});
