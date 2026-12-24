import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { checkout, createInvoice, demoAllowance, demoPayment, getInvoice, reportPayment, type DemoPayer } from "./invoices.ts";
import { NOW, VAULT, fakeChain, refusal } from "../test/fake-chain.ts";
import { Prepared } from "./vaults.ts";

const BURN = `0x${"ab".repeat(32)}`;

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

async function invoiceFor(fake: ReturnType<typeof fakeChain>, amount = "4.50") {
  const { invoice, open } = await createInvoice(sql, fake.chain, new Prepared(), { vault: VAULT, title: "Design review", amount, dueOn: "2027-01-15" }, NOW);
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
  const create = (body: object) => createInvoice(sql, chain, new Prepared(), { vault: VAULT, title: "Rent", amount: "10", ...body }, NOW);
  assert.match((await refusal(create({ title: "" })))[1], /title/);
  assert.match((await refusal(create({ amount: "0" })))[1], /above zero/);
  assert.match((await refusal(create({ amount: "1.1234567" })))[1], /amount/);
  assert.match((await refusal(create({ dueOn: "soon" })))[1], /dueOn/);
});

test("an address that isn't a Veltrin vault gets no invoice saved", async () => {
  // #given a chain where the address reads as no vault at all
  const fake = fakeChain();
  fake.chain.readVault = async () => {
    throw new Error("not a Veltrin vault");
  };
  const count = async (): Promise<string> => (await sql<{ n: string }[]>`SELECT count(*) AS n FROM invoices`)[0]!.n;
  const before = await count();

  // #when someone asks for an invoice on it
  await assert.rejects(createInvoice(sql, fake.chain, new Prepared(), { vault: VAULT, title: "Spam", amount: "1" }, NOW));

  // #then nothing was saved
  assert.equal(await count(), before);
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

test("checkout and a reported payment refuse a chain with no proven income transfer", async () => {
  // #given an open invoice
  const fake = fakeChain();
  const { invoice } = await invoiceFor(fake);
  fake.open.add(invoice.collection);
  // #when a payer asks to pay from Ethereum Sepolia before any payment from there is proven
  const [status, message] = await refusal(checkout(sql, fake.chain, invoice.id, "ethereum-sepolia"));
  // #then neither the checkout nor a report from that chain is accepted
  assert.equal(status, 400);
  assert.match(message, /aren't offered/);
  const report = { chain: "ethereum-sepolia", sourceTx: `0x${"1".repeat(64)}` };
  assert.equal((await refusal(reportPayment(sql, fake.chain, invoice.id, report)))[0], 400);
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

test("the demo payer refuses an invoice over its cap and stops at the day's limit", async () => {
  const fake = fakeChain();
  const paid: bigint[] = [];
  const payer: DemoPayer = {
    balance: async () => 1_000_000_000n,
    pay: async (amount) => {
      paid.push(amount);
      return `0x${paid.length.toString(16).padStart(64, "0")}`;
    },
  };

  const big = (await invoiceFor(fake, "5.01")).invoice;
  fake.open.add(big.collection);
  assert.equal((await refusal(demoPayment(sql, fake.chain, payer, big.id)))[0], 422);

  const small = (await invoiceFor(fake, "5")).invoice;
  assert.equal((await refusal(demoPayment(sql, fake.chain, payer, small.id)))[0], 409);
  fake.open.add(small.collection);
  for (let day = 0; day < 6; day++) await demoPayment(sql, fake.chain, payer, small.id);
  assert.equal((await refusal(demoPayment(sql, fake.chain, payer, small.id)))[0], 429);
  assert.equal(paid.length, 6);
  assert.deepEqual(await demoAllowance(sql, payer), { available: true, perPayment: "5.000000", leftToday: "0.000000" });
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
