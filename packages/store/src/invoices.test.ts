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
const OTHER_VAULT = "CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT";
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
  // #given a day's cap of 12 shared by two vaults, each allowed 10
  const caps = { perDay: 12_000_000n, perVault: 10_000_000n };
  const ours = await createInvoice(sql, newInvoice());
  const theirs = await createInvoice(sql, newInvoice(OTHER_VAULT));
  const first = await reserveDemoPayment(sql, ours.id, 5_000_000n, caps);
  const second = await reserveDemoPayment(sql, theirs.id, 5_000_000n, caps);
  assert.ok("reserved" in first && "reserved" in second);

  // #when a third payment would pass the day's cap
  // #then it is refused for the day, whatever the vault
  assert.deepEqual(await reserveDemoPayment(sql, theirs.id, 5_000_000n, caps), { full: "day" });

  // #then a released reservation frees its share again
  await confirmDemoPayment(sql, first.reserved, "0xburn");
  await releaseDemoPayment(sql, first.reserved);
  await releaseDemoPayment(sql, second.reserved);
  assert.equal(await demoSpentToday(sql), 5_000_000n);
  assert.ok("reserved" in (await reserveDemoPayment(sql, theirs.id, 5_000_000n, caps)));
});

test("one vault can't take more than its own share of the day, however many invoices it opens", async () => {
  const fresh = await temporaryDatabase();
  try {
    // #given a vault that has had 4 of its 5 today, on one invoice
    const caps = { perDay: 30_000_000n, perVault: 5_000_000n };
    const one = await createInvoice(fresh.sql, newInvoice(OTHER_VAULT));
    const another = await createInvoice(fresh.sql, newInvoice(OTHER_VAULT));
    assert.ok("reserved" in (await reserveDemoPayment(fresh.sql, one.id, 4_000_000n, caps)));

    // #when it asks for 2 more on a second invoice
    const refused = await reserveDemoPayment(fresh.sql, another.id, 2_000_000n, caps);

    // #then it is refused with what its vault has left today
    assert.deepEqual(refused, { full: "vault", vaultLeft: 1_000_000n });
  } finally {
    await fresh.drop();
  }
});

test("two demo payments racing for the last of the cap can't both pass", async () => {
  const fresh = await temporaryDatabase();
  try {
    const invoice = await createInvoice(fresh.sql, newInvoice());
    const results = await Promise.all([1, 2, 3].map(() => reserveDemoPayment(fresh.sql, invoice.id, 5_000_000n, { perDay: 10_000_000n, perVault: 10_000_000n })));
    assert.equal(results.filter((result) => "reserved" in result).length, 2);
  } finally {
    await fresh.drop();
  }
});
