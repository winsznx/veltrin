import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { getAddress } from "viem";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import type { SaleMarket } from "@veltrin/domain/planner";
import { POOL, POSITIONS, USDC, XLM } from "@veltrin/domain/testing";
import type { Database } from "@veltrin/store/database";
import { findQuote } from "@veltrin/store/quotes";
import { temporaryDatabase } from "@veltrin/store/testing";
import { find } from "@veltrin/store/transfers";
import { RequestError, createQuote, prepareTransaction, submitPayment, type PaymentChain, type VaultCall } from "./payments.ts";

const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const OWNER = Keypair.random().publicKey();
const STRANGER = Keypair.random().publicKey();
const RECIPIENT = "0x8ba1f109551bd432803012645ac136ddd64dba72";
const NOW = Date.parse("2026-12-24T12:00:00Z");

/** The Soroswap XLM and USDC pair as it stood on 24 Dec 2026. */
const SALE: SaleMarket = { asset: XLM, market: { reserveIn: 19_206_038_407_503n, reserveOut: 8_611_100_651_802n }, slippageBps: 100 };

interface FakeOptions {
  owner?: string;
  sale?: SaleMarket;
  /** What the price check finds when the payment is submitted. */
  blockersAtSubmit?: string[];
}

/** Stands in for the chains. A "signed" transaction is `signer:hash`, so tests can forge one. */
function fakeChain(cash: bigint, { owner = OWNER, sale, blockersAtSubmit = [] }: FakeOptions = {}) {
  const built: VaultCall[] = [];
  const sent: string[] = [];
  const chain: PaymentChain = {
    readVault: async () => ({
      owner,
      situation: { pool: POOL, positions: POSITIONS, usdc: USDC, cash, forwardFee: 52_666n, creditBlockers: [], sale: sale ?? null },
      prices: { checkedAt: NOW / 1000, ok: true, blockers: [], assets: [] },
    }),
    creditBlockers: async () => blockersAtSubmit,
    build: async (_owner, _vault, call) => {
      built.push(call);
      return { transaction: `unsigned:${call.method}`, hash: randomUUID() };
    },
    buildConsent: async () => ({ transaction: "unsigned:consent", hash: randomUUID() }),
    validUntil: () => null,
    verify: (transaction, hash, owner) => {
      const [signer, signedHash] = transaction.split(":");
      if (signedHash !== hash) return "the transaction differs from the one that was reviewed";
      return signer === owner ? null : "the vault's owner did not sign it";
    },
    send: async (transaction) => {
      sent.push(transaction);
    },
  };
  return { chain, built, sent };
}

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const request = { vault: VAULT, recipient: RECIPIENT, amount: "5", allowBorrow: true };

async function refusal(promise: Promise<unknown>): Promise<[number, string]> {
  const error = await promise.then(
    () => assert.fail("expected a refusal"),
    (caught: unknown) => caught,
  );
  assert.ok(error instanceof RequestError, String(error));
  return [error.status, error.message];
}

async function preparedQuote(cash: bigint, plan: string, options: FakeOptions = {}, changes: Record<string, unknown> = {}) {
  const fake = fakeChain(cash, options);
  const quote = await createQuote(sql, fake.chain, { ...request, ...changes }, NOW);
  const prepared = await prepareTransaction(sql, fake.chain, quote.id, { plan }, NOW);
  return { ...fake, quote, prepared };
}

test("a quote prices every plan in exact decimals and gross-ups the burn for the fee", async () => {
  const quote = await createQuote(sql, fakeChain(0n).chain, request, NOW);
  assert.equal(quote.recipientGetsAtLeast, "5.000000");
  assert.equal(quote.burn, "5.0526660");
  assert.equal(quote.maxFee, "0.0526660");
  assert.equal(quote.validUntil, "2026-12-24T12:02:00.000Z");
  assert.equal(quote.recommended, "credit");
  const credit = quote.plans.find(({ kind }) => kind === "credit")!;
  assert.equal(credit.borrowed, "5.0526660");
  assert.ok(Number(credit.healthAfter) < Number(credit.healthBefore));
  assert.deepEqual(quote.plans.find(({ kind }) => kind === "cash")!.reasons, ["the vault does not hold enough cash"]);
});

test("bad requests are refused before the chain is read", async () => {
  const { chain } = fakeChain(0n);
  assert.equal((await refusal(createQuote(sql, chain, { ...request, amount: "5.0000001" }, NOW)))[0], 400);
  assert.equal((await refusal(createQuote(sql, chain, { ...request, amount: "0" }, NOW)))[0], 400);
  assert.equal((await refusal(createQuote(sql, chain, { ...request, recipient: "0x12" }, NOW)))[0], 400);
  assert.equal((await refusal(createQuote(sql, chain, { ...request, vault: OWNER }, NOW)))[0], 400);
  const [, message] = await refusal(createQuote(sql, chain, { ...request, minHealth: "1.00001" }, NOW));
  assert.match(message, /above the pool's own minimum/);
});

test("a plan that cannot be used is refused, and a quote is fixed to one plan", async () => {
  const fake = fakeChain(0n);
  const quote = await createQuote(sql, fake.chain, request, NOW);
  const [status, message] = await refusal(prepareTransaction(sql, fake.chain, quote.id, { plan: "cash" }, NOW));
  assert.equal(status, 409);
  assert.match(message, /enough cash/);

  await prepareTransaction(sql, fake.chain, quote.id, { plan: "credit" }, NOW);
  assert.equal((await refusal(prepareTransaction(sql, fake.chain, quote.id, { plan: "credit" }, NOW)))[0], 409);
  assert.deepEqual(fake.built, [
    {
      method: "borrow_and_pay_out",
      borrow: 50_526_660n,
      sale: null,
      payout: { amount: 50_526_660n, maxFee: 526_660n, domain: 6, recipient: getAddress(RECIPIENT) },
    },
  ]);
});

test("a quote is made for every chain with a proven payout and refused for any other", async () => {
  // #given a vault that could pay
  const { chain } = fakeChain(60_000_000n);

  // #when each registry chain, and one that doesn't exist, is named as the destination
  for (const candidate of Object.values(EVM_CHAINS)) {
    const quoted = createQuote(sql, chain, { ...request, destination: candidate.key }, NOW);

    // #then a proven chain is quoted and an unproven one is refused as not offered
    if (candidate.proof.payout) assert.equal((await quoted).destinationChain, candidate.key);
    else assert.match((await refusal(quoted))[1], /aren't offered/);
  }
  assert.equal((await refusal(createQuote(sql, chain, { ...request, destination: "nowhere" }, NOW)))[0], 400);
});

test("a vault owned by a contract is refused at quote time, since only an account can sign here", async () => {
  // #given a vault whose owner is a contract address
  const { chain } = fakeChain(60_000_000n, { owner: VAULT });
  // #when it is quoted
  const [status, message] = await refusal(createQuote(sql, chain, request, NOW));
  // #then no quote is saved for a payment nobody could sign
  assert.equal(status, 422);
  assert.match(message, /owner is a contract/);
});

test("a sale plan becomes one sell_and_pay_out call that asks the pair for at least the burn", async () => {
  // #given a vault with no cash that can sell XLM through Soroswap
  const { built, quote } = await preparedQuote(0n, "sell", { sale: SALE });
  const sell = quote.plans.find(({ kind }) => kind === "sell")!;
  // #then the plan sells XLM and borrows nothing, and the call carries the sale and the burn
  assert.equal(sell.sold?.symbol, "XLM");
  assert.equal(sell.borrowed, "0.0000000");
  assert.equal(built[0]!.method, "sell_and_pay_out");
  assert.equal(built[0]!.borrow, 0n);
  assert.equal(built[0]!.sale!.asset, XLM);
  assert.equal(built[0]!.sale!.minimum, 50_526_660n);
  assert.equal(built[0]!.payout.amount, 50_526_660n);
});

test("keeping holdings turns selling off", async () => {
  const quote = await createQuote(sql, fakeChain(0n, { sale: SALE }).chain, { ...request, objective: "keep_holdings" }, NOW);
  assert.deepEqual(quote.plans.find(({ kind }) => kind === "sell")!.reasons, ["selling is off"]);
});

test("credit is refused at submit when the prices went stale after the quote, and the quote stays open", async () => {
  // #given a credit payment prepared while prices were fine, and a stale feed by the time it is signed
  const { chain, sent, quote, prepared } = await preparedQuote(0n, "credit", { blockersAtSubmit: ["XLM: the pool's price is out of date"] });
  // #when it is submitted
  const [status, message] = await refusal(submitPayment(sql, chain, { quote: quote.id, transaction: `${OWNER}:${prepared.hash}` }, NOW));
  // #then nothing is sent and the quote can still be used once prices recover
  assert.equal(status, 409);
  assert.match(message, /prices changed since the quote/);
  assert.deepEqual(sent, []);
  assert.equal((await findQuote(sql, quote.id))!.usedAt, null);
});

test("cash pays at submit even while a price feed is stale, since nothing is borrowed", async () => {
  const { chain, sent, quote, prepared } = await preparedQuote(60_000_000n, "cash", { blockersAtSubmit: ["XLM: stale"] });
  await submitPayment(sql, chain, { quote: quote.id, transaction: `${OWNER}:${prepared.hash}` }, NOW);
  assert.equal(sent.length, 1);
});

test("cash alone becomes a plain payout with nothing borrowed", async () => {
  const { built } = await preparedQuote(60_000_000n, "cash");
  assert.equal(built[0]!.method, "pay_out");
  assert.equal(built[0]!.borrow, 0n);
});

test("a transaction signed by anyone but the owner is refused and the quote stays open", async () => {
  const { chain, sent, quote, prepared } = await preparedQuote(0n, "credit");
  const [status, message] = await refusal(submitPayment(sql, chain, { quote: quote.id, transaction: `${STRANGER}:${prepared.hash}` }, NOW));
  assert.equal(status, 422);
  assert.equal(message, "the vault's owner did not sign it");
  assert.deepEqual(sent, []);
  assert.equal((await findQuote(sql, quote.id))!.usedAt, null);
});

test("a transaction that differs from the reviewed one is refused", async () => {
  const { chain, sent, quote } = await preparedQuote(0n, "credit");
  const [status, message] = await refusal(submitPayment(sql, chain, { quote: quote.id, transaction: `${OWNER}:other-hash` }, NOW));
  assert.equal(status, 422);
  assert.equal(message, "the transaction differs from the one that was reviewed");
  assert.deepEqual(sent, []);
});

test("an expired quote cannot be prepared or paid", async () => {
  const { chain, quote, prepared } = await preparedQuote(0n, "credit");
  const later = NOW + 2 * 60_000;
  assert.equal((await refusal(submitPayment(sql, chain, { quote: quote.id, transaction: `${OWNER}:${prepared.hash}` }, later)))[0], 409);

  const fresh = await createQuote(sql, chain, request, NOW);
  assert.equal((await refusal(prepareTransaction(sql, chain, fresh.id, { plan: "credit" }, later)))[0], 409);
});

test("a quote pays once, and its transfer records what leaves the vault", async () => {
  const { chain, sent, quote, prepared } = await preparedQuote(0n, "credit");
  const signed = `${OWNER}:${prepared.hash}`;
  const paid = await submitPayment(sql, chain, { quote: quote.id, transaction: signed }, NOW);
  assert.equal(paid.sent, "sent");
  assert.deepEqual(sent, [signed]);

  const transfer = (await find(sql, paid.transfer))!;
  assert.equal(transfer.amount, 5_052_666n);
  assert.equal(transfer.sourceTx, prepared.hash);
  assert.equal(transfer.recipient, getAddress(RECIPIENT));
  assert.equal((await findQuote(sql, quote.id))!.transferId, paid.transfer);

  const [status, message] = await refusal(submitPayment(sql, chain, { quote: quote.id, transaction: signed }, NOW));
  assert.equal(status, 409);
  assert.match(message, /already been paid/);
  assert.equal(sent.length, 1);
});
