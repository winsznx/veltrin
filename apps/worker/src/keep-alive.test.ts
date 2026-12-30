import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { Database } from "@veltrin/store/database";
import { createInvoice, findInvoice, markListed, type Invoice } from "@veltrin/store/invoices";
import { saveSweep, settleSweep } from "@veltrin/store/sweeps";
import { temporaryDatabase } from "@veltrin/store/testing";
import { RENEWED_PER_PASS, RENEW_TO_LEDGERS, RENEW_WITHIN_LEDGERS, keepAliveOnce, type Rent } from "./keep-alive.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE transfers, transfer_events, invoices CASCADE`);

const LEDGER = 5_000_000;
const LAPSING = LEDGER + RENEW_WITHIN_LEDGERS - 1;

async function opened(): Promise<Invoice> {
  const id = randomUUID();
  await createInvoice(sql, { id, vault: "vault", invoice: randomBytes(32), collection: `C${id}`, amount: 1_000_000n, title: "Design work", dueOn: null });
  await markListed(sql, id);
  return (await findInvoice(sql, id))!;
}

/** Marks an invoice paid in full by a sweep of its address. */
async function paid(invoice: Invoice): Promise<void> {
  const tx = randomUUID();
  await saveSweep(sql, { tx, invoiceId: invoice.id, validUntil: new Date() });
  await settleSweep(sql, tx, { received: 10_000_000n, repaid: 0n, reserved: 0n, released: 10_000_000n });
}

/** Contracts live through the ledgers given, and any other through 90 days from now. */
function rentOf(until: Record<string, number | null>) {
  const restored: string[] = [];
  const extended: string[] = [];
  const rent: Rent = {
    ledger: async () => LEDGER,
    liveUntil: async (contracts) => contracts.map((contract) => (contract in until ? until[contract]! : LEDGER + RENEW_TO_LEDGERS)),
    restore: async (contracts) => void restored.push(...contracts),
    extend: async (contracts) => void extended.push(...contracts),
  };
  return { rent, restored, extended };
}

const empty = { hasFunds: async () => false };

test("an unpaid invoice's address about to lapse is renewed, and one with time left isn't", async () => {
  // #given two open invoices, one with under 30 days left
  const lapsing = await opened();
  await opened();
  const { rent, extended } = rentOf({ [lapsing.collection]: LAPSING });

  // #when the worker looks
  await keepAliveOnce(sql, rent, empty, () => {});

  // #then only that one is renewed
  assert.deepEqual(extended, [lapsing.collection]);
});

test("an archived address is restored before it is extended", async () => {
  // #given an open invoice whose address lapsed last week
  const { collection } = await opened();
  const { rent, restored, extended } = rentOf({ [collection]: 0 });

  // #when the worker looks
  await keepAliveOnce(sql, rent, empty, () => {});

  // #then it comes back and gets a full term
  assert.deepEqual([restored, extended], [[collection], [collection]]);
});

test("a paid invoice's empty address is left to lapse", async () => {
  // #given an invoice paid in full, with nothing left at its address
  const invoice = await opened();
  await paid(invoice);
  const { rent, extended } = rentOf({ [invoice.collection]: LAPSING });

  // #when the worker looks
  await keepAliveOnce(sql, rent, empty, () => {});

  // #then the keeper pays nothing for it
  assert.deepEqual(extended, []);
});

test("a paid invoice's address that still holds money is renewed", async () => {
  // #given one paid twice, the second payment still at its address
  const invoice = await opened();
  await paid(invoice);
  const { rent, extended } = rentOf({ [invoice.collection]: LAPSING });

  // #when the worker looks
  await keepAliveOnce(sql, rent, { hasFunds: async () => true }, () => {});

  // #then it stays alive
  assert.deepEqual(extended, [invoice.collection]);
});

test("the vault that sweeps an open invoice is renewed with it, once however many invoices it has", async () => {
  // #given two open invoices of a vault about to lapse
  await opened();
  await opened();
  const { rent, extended } = rentOf({ vault: LAPSING });

  // #when the worker looks
  await keepAliveOnce(sql, rent, empty, () => {});

  // #then the vault is renewed once
  assert.deepEqual(extended, ["vault"]);
});

test("a pass renews a limited number, so many lapsing at once can't cost the keeper more", async () => {
  // #given more lapsing addresses than one pass renews
  const until: Record<string, number> = {};
  for (let made = 0; made <= RENEWED_PER_PASS; made++) until[(await opened()).collection] = LAPSING;
  const { rent, extended } = rentOf(until);

  // #when the worker looks once
  await keepAliveOnce(sql, rent, empty, () => {});

  // #then it stops at the limit
  assert.equal(extended.length, RENEWED_PER_PASS);
});
