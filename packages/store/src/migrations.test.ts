import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import type { Database } from "./database.ts";
import { createInvoice, type Invoice } from "./invoices.ts";
import { receivedInto } from "./received.ts";
import { saveSweep, settleSweep } from "./sweeps.ts";
import { advance, claim, find, register } from "./transfers.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE schedule_runs, transfers, transfer_events, quotes, allocations, vault_events, invoices CASCADE`);

const run = async (name: string): Promise<void> => void (await sql.unsafe(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8")));

/** A delivered 1 USDC payment the old worker gave up splitting, as it left it. */
async function stoppedAfterDelivery(): Promise<{ paid: Invoice; transfer: string }> {
  const id = randomUUID();
  const paid = await createInvoice(sql, { id, vault: "vault", invoice: Buffer.from(id.replaceAll("-", "").padEnd(64, "0"), "hex"), collection: `C${id}`, amount: 1_000_000n, title: "Design work", dueOn: null });
  const { id: transfer } = await register(sql, {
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
  let held = (await claim(sql, 0))!;
  for (const to of ["ATTESTATION_PENDING", "ATTESTED"] as const) held = await advance(sql, held, to);
  held = await advance(sql, held, "DELIVERY_CONFIRMED", { delivered: 1_000_000n });
  await advance(sql, held, "ACTION_REQUIRED", { problem: "allocate has failed for a day" });
  return { paid, transfer };
}

test("a delivered payment that stopped waiting for its split goes back to waiting", async () => {
  // #given one the old worker stopped, with nothing splitting it since
  const { transfer } = await stoppedAfterDelivery();

  // #when the migration runs
  await run("023_split_waits.sql");

  // #then the worker takes it up again
  assert.equal((await find(sql, transfer))?.state, "DELIVERY_CONFIRMED");
});

test("a delivered payment a sweep split after it stopped is settled against that sweep and counts once", async () => {
  // #given one the old worker stopped, then swept once the rule was resumed
  const { paid, transfer } = await stoppedAfterDelivery();
  await saveSweep(sql, { tx: "sweep", invoiceId: paid.id, validUntil: new Date() });
  await settleSweep(sql, "sweep", { received: 10_000_000n, repaid: 0n, reserved: 0n, released: 10_000_000n });

  // #when the migration runs
  await run("023_split_waits.sql");

  // #then its receipt has the sweep's split and the invoice counts the money once
  const settled = await find(sql, transfer);
  assert.deepEqual([settled?.state, settled?.allocationTx, await receivedInto(sql, paid)], ["RECONCILED", "sweep", 10_000_000n]);
});

test("a direct payout the worker wouldn't relay goes back to waiting for whoever delivers it", async () => {
  // #given one the old worker stopped for being under 1 USDC
  const { id } = await register(sql, { direction: "out", speed: "standard", sourceDomain: 27, destinationDomain: 6, sourceTx: randomUUID(), sourceValidUntil: null, vault: "vault", recipient: "payee", invoice: null, amount: 1n });
  await sql`UPDATE transfers SET made_outside_app = true WHERE id = ${id}`;
  const attested = await advance(sql, await advance(sql, (await claim(sql, 0))!, "ATTESTATION_PENDING"), "ATTESTED", { message: "0x", attestation: "0x" });
  await advance(sql, attested, "ACTION_REQUIRED", { problem: "this payout was made outside the app and is under the 1 USDC the worker relays itself" });

  // #when the migration runs
  await run("025_outside_payouts_wait.sql");

  // #then the worker watches it again
  assert.equal((await find(sql, id))?.state, "ATTESTED");
});
