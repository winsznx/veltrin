import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Database } from "./database.ts";
import { confirmDemoPayment, createInvoice, demoSpentToday, findInvoice, findInvoiceByKey, listInvoices, releaseDemoPayment, reserveDemoPayment, untrackedInvoices, type Invoice } from "./invoices.ts";
import { register } from "./transfers.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const newInvoice = (vault = VAULT, amount = 10_000_000n) => {
  const id = randomUUID();
  return { id, vault, invoice: Buffer.from(id.replaceAll("-", "").padEnd(64, "0"), "hex"), collection: `C${id}`, amount, title: "Design work", dueOn: "2027-01-05" };
};

test("an invoice is found by its id and by its collection key, with its terms intact", async () => {
  const created = await createInvoice(sql, newInvoice());
  const byId = await findInvoice(sql, created.id);
  const byKey = await findInvoiceByKey(sql, created.invoice);
  assert.deepEqual(byId, created);
  assert.deepEqual(byKey, created);
  assert.equal(created.amount, 10_000_000n);
  assert.equal(created.dueOn, "2027-01-05");
});

test("a vault lists only its own invoices, newest first", async () => {
  const other = "CBKZFI3WXYHWULGKZM5NYYVUWVOVVQQH2CU6HE34WMW6MGCZEJ7ENNSV";
  const first = await createInvoice(sql, newInvoice(other));
  const second = await createInvoice(sql, newInvoice(other));
  const listed = await listInvoices(sql, other, 10);
  assert.deepEqual(listed.map(({ id }) => id), [second.id, first.id]);
});

test("only invoices no unsettled transfer is paying count as untracked", async () => {
  // #given one invoice nobody is paying, one with a transfer on its way and one whose transfer settled
  const quiet = await createInvoice(sql, newInvoice());
  const followed = await createInvoice(sql, newInvoice());
  const settled = await createInvoice(sql, newInvoice());
  const paying = (invoice: Invoice) =>
    register(sql, {
      direction: "in",
      speed: "fast",
      sourceDomain: 6,
      destinationDomain: 27,
      sourceTx: randomUUID(),
      sourceValidUntil: null,
      vault: invoice.vault,
      recipient: invoice.collection,
      invoice: invoice.invoice,
      amount: null,
    });
  await paying(followed);
  const done = await paying(settled);
  await sql`UPDATE transfers SET state = 'RECONCILED' WHERE id = ${done.id}`;

  // #when the worker asks which addresses to watch
  const watched = new Set((await untrackedInvoices(sql, 1_000)).map(({ id }) => id));

  // #then it watches the quiet one and the settled one, and leaves the followed one to its transfer
  assert.ok(watched.has(quiet.id));
  assert.ok(watched.has(settled.id));
  assert.ok(!watched.has(followed.id));
});

test("an invoice can't ask for nothing", async () => {
  await assert.rejects(createInvoice(sql, newInvoice(VAULT, 0n)));
});

test("demo payments stop at the daily cap, and a reservation that was never sent frees its share", async () => {
  const invoice = await createInvoice(sql, newInvoice());
  const cap = 12_000_000n;
  const first = await reserveDemoPayment(sql, invoice.id, 5_000_000n, cap);
  const second = await reserveDemoPayment(sql, invoice.id, 5_000_000n, cap);
  assert.ok(first && second);
  assert.equal(await reserveDemoPayment(sql, invoice.id, 5_000_000n, cap), null);

  await confirmDemoPayment(sql, first, "0xburn");
  await releaseDemoPayment(sql, first);
  await releaseDemoPayment(sql, second);
  assert.equal(await demoSpentToday(sql), 5_000_000n);
  assert.ok(await reserveDemoPayment(sql, invoice.id, 5_000_000n, cap));
});

test("two demo payments racing for the last of the cap can't both pass", async () => {
  const fresh = await temporaryDatabase();
  try {
    const invoice = await createInvoice(fresh.sql, newInvoice());
    const results = await Promise.all([1, 2, 3].map(() => reserveDemoPayment(fresh.sql, invoice.id, 5_000_000n, 10_000_000n)));
    assert.equal(results.filter(Boolean).length, 2);
  } finally {
    await fresh.drop();
  }
});
