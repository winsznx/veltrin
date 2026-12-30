import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { StrKey } from "@stellar/stellar-sdk";
import { OperationUnconfirmed } from "@veltrin/chains/gasless";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import type { Database } from "@veltrin/store/database";
import { findInvoice } from "@veltrin/store/invoices";
import { saveSweep, settleSweep } from "@veltrin/store/sweeps";
import { SPLIT_BLOCKED } from "@veltrin/domain/transfer";
import { temporaryDatabase } from "@veltrin/store/testing";
import { advance, claim, postpone, register, type Claim } from "@veltrin/store/transfers";
import { checkout, createInvoice, demoAllowance, demoPayment, getInvoice, printableInvoice, reportPayment, vaultInvoices, type DemoPayer } from "./invoices.ts";
import { NOW, VAULT, fakeChain, refusal } from "../test/fake-chain.ts";
import { Prepared } from "./vaults.ts";

const BURN = `0x${"ab".repeat(32)}`;

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

async function invoiceFor(fake: ReturnType<typeof fakeChain>, amount = "4.50", vault = VAULT) {
  const { invoice, open } = await createInvoice(sql, fake.chain, new Prepared(sql), { vault, title: "Design review", amount, dueOn: "2027-01-15" }, NOW);
  return { invoice, open };
}

test("an invoice is saved with its own address and the transaction that opens it", async () => {
  const fake = fakeChain();
  const { invoice, open } = await invoiceFor(fake);
  assert.equal(invoice.status, "not_open");
  assert.equal(invoice.amount, "4.500000");
  assert.match(invoice.collection, /^C[A-Z2-7]{55}$/);
  assert.equal(open.label, "Open the invoice's address");
  assert.equal(fake.built.at(-1)?.kind, "open_collection");
});

test("terms outside the limits are refused before anything is saved", async () => {
  const { chain } = fakeChain();
  const create = (body: object) => createInvoice(sql, chain, new Prepared(sql), { vault: VAULT, title: "Rent", amount: "10", ...body }, NOW);
  assert.match((await refusal(create({ title: "" })))[1], /title/);
  assert.match((await refusal(create({ amount: "0" })))[1], /above zero/);
  assert.match((await refusal(create({ amount: "1.1234567" })))[1], /amount/);
  assert.match((await refusal(create({ dueOn: "soon" })))[1], /dueOn/);
});

test("an address that isn't a Veltrin vault gets no invoice saved", async () => {
  // #given a chain where the address reads as no vault at all
  const fake = fakeChain();
  fake.chain.ownerOf = async () => {
    throw new Error("not a Veltrin vault");
  };
  const count = async (): Promise<string> => (await sql<{ n: string }[]>`SELECT count(*) AS n FROM invoices`)[0]!.n;
  const before = await count();

  // #when someone asks for an invoice on it
  await assert.rejects(createInvoice(sql, fake.chain, new Prepared(sql), { vault: VAULT, title: "Spam", amount: "1" }, NOW));

  // #then nothing was saved
  assert.equal(await count(), before);
});

test("an invoice anyone asked for stays out of the vault's list until its address is open", async () => {
  // #given an invoice a stranger asked for on a vault, whose address nobody opened
  const fake = fakeChain();
  const vault = StrKey.encodeContract(randomBytes(32));
  const { invoice } = await invoiceFor(fake, "999999", vault);

  // #when the vault's invoices are read
  const before = await vaultInvoices(sql, fake.chain, vault);

  // #then it isn't there
  assert.deepEqual(before, []);
});

test("an invoice joins its vault's list once its address is seen open", async () => {
  // #given an invoice whose address the owner has since opened
  const fake = fakeChain();
  const vault = StrKey.encodeContract(randomBytes(32));
  const { invoice } = await invoiceFor(fake, "4.50", vault);
  fake.open.add(invoice.collection);

  // #when its page is read once, and then the vault's list
  await getInvoice(sql, fake.chain, invoice.id);
  const listed = await vaultInvoices(sql, fake.chain, vault);

  // #then it is listed as open
  assert.deepEqual(listed.map(({ id, status }) => ({ id, status })), [{ id: invoice.id, status: "open" }]);
});

test("an invoice nobody opened can't be printed", async () => {
  // #given an invoice whose address nobody opened
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);

  // #when someone asks for its PDF
  const [status, message] = await refusal(printableInvoice(sql, fake.chain, invoice.id));

  // #then it is refused
  assert.deepEqual([status, message], [409, "the owner hasn't opened this invoice yet"]);
});

test("checkout asks the payer to send the invoice amount with Circle's fee on top", async () => {
  // #given
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  // #when
  const calls = await checkout(sql, fake.chain, invoice.id);
  // #then
  assert.deepEqual([calls.amount, calls.send, calls.maxFee], ["4.500000", "4.502600", "0.002600"]);
  assert.deepEqual([calls.chain, calls.chainId], ["base-sepolia", 84_532]);
});

test("checkout asks for the standard speed when Circle's fast allowance can't cover the payment", async () => {
  // #given an open 4.50 USDC invoice and 1 USDC of fast allowance left at Circle
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  fake.state.fastAllowance = 1_000_000n;

  // #then the payer isn't promised a fast transfer
  const { speed, landsIn } = await checkout(sql, fake.chain, invoice.id);
  assert.deepEqual([speed, landsIn], ["standard", "about 20 minutes"]);
});

test("checkout offers every chain with a proven income transfer and refuses any other", async () => {
  // #given an open invoice
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);

  // #when a payer asks to pay from each registry chain
  for (const candidate of Object.values(EVM_CHAINS)) {
    const asked = checkout(sql, fake.chain, invoice.id, candidate.key);

    // #then a proven chain gets its checkout and an unproven one is refused as not offered
    if (candidate.proof.income) assert.equal((await asked).chain, candidate.key);
    else assert.match((await refusal(asked))[1], /aren't offered/);
  }
});

test("checkout and a reported payment refuse a chain that isn't in the registry", async () => {
  // #given an open invoice
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  // #when a payer names a chain Veltrin doesn't know
  const [status] = await refusal(checkout(sql, fake.chain, invoice.id, "nowhere"));
  const report = { chain: "nowhere", sourceTx: `0x${"1".repeat(64)}` };
  // #then neither the checkout nor the report is accepted
  assert.deepEqual([status, (await refusal(reportPayment(sql, fake.chain, invoice.id, report)))[0]], [400, 400]);
});

test("a reported payment is tracked only once Base shows it pays this invoice's address", async () => {
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);

  assert.equal((await refusal(reportPayment(sql, fake.chain, invoice.id, { sourceTx: BURN })))[0], 409);
  fake.burns.set(BURN, { status: "not_a_payment" });
  assert.match((await refusal(reportPayment(sql, fake.chain, invoice.id, { sourceTx: BURN })))[1], /doesn't pay/);

  fake.burns.set(BURN, { status: "burned", amount: 4_500_000n, speed: "fast", depositor: "0x0000000000000000000000000000000000000001" });
  const tracked = await reportPayment(sql, fake.chain, invoice.id, { sourceTx: BURN });
  assert.equal(tracked.state, "SOURCE_SUBMITTING");

  const shown = await getInvoice(sql, fake.chain, invoice.id);
  assert.equal(shown.status, "paying");
  assert.equal(shown.payments.length, 1);
});

test("a burn too small to pay the invoice leaves its checkout open", async () => {
  // #given an open 4.50 USDC invoice someone reported a 0.000001 USDC burn to
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  const dust = `0x${"d5".repeat(32)}`;
  fake.burns.set(dust, { status: "burned", amount: 1n, speed: "standard", depositor: "0x0000000000000000000000000000000000000001" });

  // #when it is on its way
  await reportPayment(sql, fake.chain, invoice.id, { sourceTx: dust });

  // #then the invoice still asks to be paid
  assert.equal((await getInvoice(sql, fake.chain, invoice.id)).status, "open");
});

test("a burn already recorded for a different payment is refused with a 409", async () => {
  // #given a burn hash the API already recorded as a payout from another vault
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  const reused = `0x${"cd".repeat(32)}`;
  await register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTx: reused,
    sourceValidUntil: null,
    vault: "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR",
    recipient: "0xabc",
    invoice: null,
    amount: 1n,
  });
  fake.burns.set(reused, { status: "burned", amount: 4_500_000n, speed: "fast", depositor: "0x0000000000000000000000000000000000000001" });

  // #when a payer reports the same hash against this invoice
  const [status, message] = await refusal(reportPayment(sql, fake.chain, invoice.id, { sourceTx: reused }));

  // #then it's refused plainly instead of failing inside the API
  assert.deepEqual([status, message], [409, "that transaction is already recorded for a different payment"]);
});

test("an invoice paid by a straight USDC transfer reads as paid once the worker's sweep lands", async () => {
  // #given an open 4.50 USDC invoice whose address someone paid directly, and the worker's sweep of it
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  const tx = randomBytes(32).toString("hex");
  await saveSweep(sql, { tx, invoiceId: invoice.id, validUntil: new Date(NOW + 60_000) });
  const whileSending = (await getInvoice(sql, fake.chain, invoice.id)).status;

  // #when the sweep lands, having received 4.50 USDC in Stellar's seven decimals
  await settleSweep(sql, tx, { received: 45_000_000n, repaid: 0n, reserved: 0n, released: 45_000_000n });
  const shown = await getInvoice(sql, fake.chain, invoice.id);

  // #then it was open while the sweep was in flight, and is paid in full after
  assert.deepEqual([whileSending, shown.status, shown.received], ["open", "paid", "4.500000"]);
});

test("half a payment the sweep took, reported afterwards, leaves the invoice half paid", async () => {
  // #given an open 4 USDC invoice whose payer delivered 2 USDC themselves, already swept
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake, "4");
  fake.open.add(invoice.collection);
  const tx = randomBytes(32).toString("hex");
  await saveSweep(sql, { tx, invoiceId: invoice.id, validUntil: new Date(NOW + 60_000) });
  await settleSweep(sql, tx, { received: 20_000_000n, repaid: 0n, reserved: 0n, released: 20_000_000n, position: 200n });

  // #when the payer reports that burn and the worker proves its delivery
  await deliverInto(invoice.id, { delivered: 2_000_000n, deliveredPosition: 100n });
  const shown = await getInvoice(sql, fake.chain, invoice.id);

  // #then the 2 USDC is counted once
  assert.deepEqual([shown.status, shown.received], ["partly_paid", "2.000000"]);
});

test("a paid invoice whose split the owner's rule blocks stays paid and says what fixes it", async () => {
  // #given an open 4.50 USDC invoice paid in full by a payment the worker followed to its delivery
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  const held = await deliverInto(invoice.id, { delivered: 4_500_000n, deliveredPosition: 100n });

  // #when the paused rule has refused its split
  await postpone(sql, held, 60_000, SPLIT_BLOCKED.paused);
  const shown = await getInvoice(sql, fake.chain, invoice.id);

  // #then it is still paid in full, with the warning beside it
  assert.deepEqual([shown.status, shown.received, /income rule is paused/.test(shown.splitWarning ?? "")], ["paid", "4.500000", true]);
});

test("a delivered payment that stopped for a person still counts", async () => {
  // #given an invoice paid in full by a proven delivery
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  const held = await deliverInto(invoice.id, { delivered: 4_500_000n, deliveredPosition: 100n });

  // #when its transfer stops for a person afterwards
  await advance(sql, held, "ACTION_REQUIRED", { problem: "the split can't be found" });

  // #then the invoice is still paid
  assert.equal((await getInvoice(sql, fake.chain, invoice.id)).status, "paid");
});

/** Follows one payment into an invoice as far as its proven delivery, and returns the worker's hold on it. */
async function deliverInto(id: string, delivery: { delivered: bigint; deliveredPosition: bigint }): Promise<Claim> {
  const { vault, collection, invoice } = (await findInvoice(sql, id))!;
  const { id: transfer } = await register(sql, {
    direction: "in",
    speed: "fast",
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTx: `0x${randomBytes(32).toString("hex")}`,
    sourceValidUntil: null,
    vault,
    recipient: collection,
    invoice,
    amount: null,
  });
  await sql`UPDATE transfers SET next_attempt_at = '2000-01-01' WHERE id = ${transfer}`;
  let held = (await claim(sql, 60_000))!;
  for (const to of ["ATTESTATION_PENDING", "ATTESTED"] as const) held = await advance(sql, held, to);
  return advance(sql, held, "DELIVERY_CONFIRMED", delivery);
}

function countingPayer(): { payer: DemoPayer; paid: bigint[] } {
  const paid: bigint[] = [];
  const payer: DemoPayer = {
    balance: async () => 1_000_000_000n,
    pay: async (amount) => {
      paid.push(amount);
      return `0x${randomBytes(32).toString("hex")}`;
    },
  };
  return { payer, paid };
}

const someVault = (): string => StrKey.encodeContract(randomBytes(32));

test("the demo payer refuses an invoice over its cap, or one that isn't open yet", async () => {
  // #given a payer and two invoices, one over the 5 USDC cap and one under it but not open
  const fake = fakeChain();
  const { payer } = countingPayer();
  const big = (await invoiceFor(fake, "5.01", someVault())).invoice;
  fake.open.add(big.collection);
  const unopened = (await invoiceFor(fake, "5", someVault())).invoice;

  // #when each asks the demo payer
  const refused = [await refusal(demoPayment(sql, fake.chain, payer, big.id)), await refusal(demoPayment(sql, fake.chain, payer, unopened.id))];

  // #then both are refused for their own reason
  assert.deepEqual(refused.map(([status]) => status), [422, 409]);
});

test("one vault gets the demo payer's share once a day, however many invoices it opens", async () => {
  // #given a vault whose first invoice the demo payer already paid today
  const fake = fakeChain();
  const { payer, paid } = countingPayer();
  const vault = someVault();
  const first = (await invoiceFor(fake, "5", vault)).invoice;
  const second = (await invoiceFor(fake, "1", vault)).invoice;
  fake.open.add(first.collection).add(second.collection);
  await demoPayment(sql, fake.chain, payer, first.id);

  // #when it asks again on a second invoice
  const [status, message] = await refusal(demoPayment(sql, fake.chain, payer, second.id));

  // #then it is told the vault has had its share, and nothing more is sent
  assert.deepEqual([status, message, paid.length], [429, "the demo payer sends up to 5.000000 USDC a day to each vault, and this vault has had its share today. Try again tomorrow or pay from your own Base wallet", 1]);
});

test("the demo payer stops at the day's limit across every vault", async () => {
  // #given a fresh day that six vaults have each spent 5 USDC of
  const fresh = await temporaryDatabase();
  try {
    const fake = fakeChain();
    const { payer } = countingPayer();
    const make = async () => {
      const { invoice } = await createInvoice(fresh.sql, fake.chain, new Prepared(fresh.sql), { vault: someVault(), title: "Design review", amount: "5", dueOn: "2027-01-15" }, NOW);
      fake.open.add(invoice.collection);
      return invoice;
    };
    for (let vault = 0; vault < 6; vault++) await demoPayment(fresh.sql, fake.chain, payer, (await make()).id);

    // #when a seventh vault asks
    const [status] = await refusal(demoPayment(fresh.sql, fake.chain, payer, (await make()).id));

    // #then the day is spent for everyone, and the allowance says so
    assert.deepEqual([status, await demoAllowance(fresh.sql, payer)], [429, { available: true, perPayment: "5.000000", perVault: "5.000000", leftToday: "0.000000" }]);
  } finally {
    await fresh.drop();
  }
});

test("a demo payment that fails on Base gives its share of the day back", async () => {
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake, "1");
  fake.open.add(invoice.collection);
  const failing: DemoPayer = { balance: async () => 1_000_000_000n, pay: () => Promise.reject(new Error("nonce too low")) };
  const before = await demoAllowance(sql, failing);
  await refusal(demoPayment(sql, fake.chain, failing, invoice.id));
  assert.deepEqual(await demoAllowance(sql, failing), before);
  assert.equal((await refusal(demoPayment(sql, fake.chain, null, invoice.id)))[0], 503);
});

test("a demo payment that was sent but isn't confirmed is never called unsent, and keeps its share of the day", async () => {
  // #given a demo payer whose operation went out and hasn't shown on Base
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake, "1", someVault());
  fake.open.add(invoice.collection);
  const slow: DemoPayer = { balance: async () => 1_000_000_000n, pay: () => Promise.reject(new OperationUnconfirmed("sent")) };
  const before = Number((await demoAllowance(sql, slow)).leftToday);

  // #when a visitor asks for it
  const [status, message] = await refusal(demoPayment(sql, fake.chain, slow, invoice.id));

  // #then they're told it was sent, and it still counts toward the day
  assert.deepEqual([status, /Nothing was sent/.test(message), before - Number((await demoAllowance(sql, slow)).leftToday)], [504, false, 1]);
});

test("the demo payer says it is out of funds before trying to send", async () => {
  // #given
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake, "2.50");
  fake.open.add(invoice.collection);
  const sent: bigint[] = [];
  const short: DemoPayer = { balance: async () => 993_842n, pay: async (amount) => (sent.push(amount), `0x${"cd".repeat(32)}`) };
  // #when
  const [status, message] = await refusal(demoPayment(sql, fake.chain, short, invoice.id));
  // #then
  assert.deepEqual([status, /out of test USDC/.test(message), sent.length], [503, true, 0]);
});

test("the demo allowance never offers more than the payer holds after gas", async () => {
  const empty: DemoPayer = { balance: async () => 50_000n, pay: () => Promise.reject(new Error("unused")) };
  assert.equal((await demoAllowance(sql, empty)).leftToday, "0.000000");
});

/** The vault the old invoices below are made on, so no other test's invoices are among them. */
const OLD_VAULT = StrKey.encodeContract(randomBytes(32));

/** An invoice made two days ago, past the day an unopened one is kept. */
async function oldInvoice(fake: ReturnType<typeof fakeChain>) {
  const { invoice } = await invoiceFor(fake, "2", OLD_VAULT);
  await sql`UPDATE invoices SET created_at = now() - interval '2 days' WHERE id = ${invoice.id}`;
  return invoice;
}

test("a paid invoice nobody ever fetched is kept when old unopened ones are forgotten", async () => {
  // #given an invoice made two days ago, paid by a transfer Veltrin followed, and never fetched
  const fake = fakeChain();
  const paid = await oldInvoice(fake);
  await register(sql, {
    direction: "in",
    speed: "fast",
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTx: `0x${randomBytes(32).toString("hex")}`,
    sourceValidUntil: null,
    vault: OLD_VAULT,
    recipient: paid.collection,
    invoice: (await findInvoice(sql, paid.id))!.invoice,
    amount: null,
  });

  // #when someone makes a new invoice, which forgets old unopened ones
  await invoiceFor(fake);

  // #then the paid one is still there
  assert.equal((await findInvoice(sql, paid.id))?.id, paid.id);
});

test("an old invoice whose address holds USDC is kept though nobody opened it", async () => {
  // #given an invoice made two days ago, unopened, whose address someone sent USDC to
  const fake = fakeChain();
  const funded = await oldInvoice(fake);
  fake.held.set(funded.collection, 1n);

  // #when someone makes a new invoice
  await invoiceFor(fake);

  // #then it is still there
  assert.equal((await findInvoice(sql, funded.id))?.id, funded.id);
});

test("an old invoice whose address was opened but never fetched is listed for its vault", async () => {
  // #given an invoice made two days ago whose address the owner opened, never fetched since
  const fake = fakeChain();
  const opened = await oldInvoice(fake);
  fake.open.add(opened.collection);

  // #when someone makes a new invoice
  await invoiceFor(fake);

  // #then the vault lists it
  assert.ok((await vaultInvoices(sql, fake.chain, OLD_VAULT)).some(({ id }) => id === opened.id));
});

test("an old invoice nobody opened, paid or sent anything to is forgotten", async () => {
  // #given an invoice made two days ago, unopened, unpaid and with nothing at its address
  const fake = fakeChain();
  const empty = await oldInvoice(fake);

  // #when someone makes a new invoice
  await invoiceFor(fake);

  // #then it is gone
  assert.equal(await findInvoice(sql, empty.id), undefined);
});
