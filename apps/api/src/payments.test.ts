import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { getAddress } from "viem";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import type { SaleMarket } from "@veltrin/domain/planner";
import { POOL, POSITIONS, USDC, XLM } from "@veltrin/domain/testing";
import type { Database } from "@veltrin/store/database";
import { findQuote } from "@veltrin/store/quotes";
import { temporaryDatabase } from "@veltrin/store/testing";
import { find } from "@veltrin/store/transfers";
import { RequestError, createQuote, prepareTransaction, submitPayment, type PaymentChain, type Sponsor, type VaultCall } from "./payments.ts";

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
  sponsor?: Sponsor;
}

const SMART_ACCOUNT = StrKey.encodeContract(Buffer.alloc(32, 9));

const invocation = (method: string) =>
  new xdr.InvokeContractArgs({ contractAddress: new Address(VAULT).toScAddress(), functionName: method, args: [] });

/** The owner's auth entry for `method`, unsigned unless `signature` is given. */
const ownerEntry = (method: string, { nonce = 5n, signer = SMART_ACCOUNT, signature = xdr.ScVal.scvVoid() as xdr.ScVal } = {}) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({ address: new Address(signer).toScAddress(), nonce, signatureExpirationLedger: 900, signature }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invocation(method)), subInvocations: [] }),
  });
const signedEntry = (method: string, options: { nonce?: bigint; signer?: string } = {}) => ownerEntry(method, { ...options, signature: xdr.ScVal.scvSymbol("signed") }).toXdr("base64");

/** Stands in for the chains. A "signed" transaction is `signer:hash`, so tests can forge one. */
function fakeChain(cash: bigint, { owner = OWNER, sale, blockersAtSubmit = [], sponsor }: FakeOptions = {}) {
  const built: VaultCall[] = [];
  const sent: string[] = [];
  const chain: PaymentChain = {
    ownerOf: async () => owner,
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
    buildForContract: async (_vault, call) => {
      built.push(call);
      return { func: xdr.HostFunction.hostFunctionTypeInvokeContract(invocation(call.method)).toXdr("base64"), auth: [ownerEntry(call.method).toXdr("base64")] };
    },
    sponsor,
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

test("a vault owned by a contract is refused at quote time when this server pays no network fees", async () => {
  // #given a vault whose owner is a contract address, and no fee relay
  const { chain } = fakeChain(60_000_000n, { owner: VAULT });
  // #when it is quoted
  const [status, message] = await refusal(createQuote(sql, chain, request, NOW));
  // #then no quote is saved for a payment nothing could send
  assert.equal(status, 422);
  assert.match(message, /owner is a contract, and this server isn't paying network fees/);
});

/** A fee relay that records what it was asked to send, calling `beforeSend` with a made-up hash. */
function fakeSponsor(outcome: "sent" | "refused before" | "not accepted" | "pending" = "sent") {
  const asked: { func: string; auth: string[]; recordedFirst: boolean }[] = [];
  const hash = "ab".repeat(32);
  const sponsor: Sponsor = async (func, auth, beforeSend) => {
    if (outcome === "refused before") throw new RequestError(422, "the network would refuse this: Error(Auth, InvalidAction)");
    let recordedFirst = false;
    await beforeSend({ hash, validUntil: new Date(NOW + 60_000) }).then(() => (recordedFirst = true));
    asked.push({ func: func.toXdr("base64"), auth: auth.map((entry) => entry.toXdr("base64")), recordedFirst });
    if (outcome === "not accepted") throw new RequestError(502, "the network did not accept it");
    return { data: { hash, status: outcome === "pending" ? "PENDING" : "SUCCESS" } };
  };
  return { sponsor, asked, hash };
}

async function contractOwnedQuote(sponsor: Sponsor) {
  const fake = fakeChain(60_000_000n, { owner: SMART_ACCOUNT, sponsor });
  const quote = await createQuote(sql, fake.chain, request, NOW);
  const prepared = await prepareTransaction(sql, fake.chain, quote.id, { plan: "cash" }, NOW);
  return { ...fake, quote, prepared };
}

test("a contract owner gets the call and its auth entries to sign, not a transaction", async () => {
  // #given a vault owned by a smart account, with the fee relay on
  const { prepared } = await contractOwnedQuote(fakeSponsor().sponsor);

  // #when its cash plan is prepared
  // #then it carries the pay_out host function and the owner's one unsigned entry
  assert.deepEqual([prepared.transaction, "auth" in prepared && prepared.auth.length], [null, 1]);
});

test("a contract owner's signed payment goes through the fee relay, recorded under the relayed hash before it's sent", async () => {
  // #given a prepared payment and a relay
  const relay = fakeSponsor();
  const { chain, quote } = await contractOwnedQuote(relay.sponsor);

  // #when the owner's signed entry is submitted
  const paid = await submitPayment(sql, chain, { quote: quote.id, auth: [signedEntry("pay_out")] }, NOW);

  // #then the relay sent the signed entry, the transfer follows the relayed hash, and it was recorded first
  const transfer = await find(sql, paid.transfer);
  assert.deepEqual([paid.sent, transfer?.sourceTx, relay.asked[0]?.auth, relay.asked[0]?.recordedFirst], ["sent", relay.hash, [signedEntry("pay_out")], true]);
});

test("an auth entry that isn't the one prepared is refused, and nothing is relayed", async () => {
  // #given a prepared payment
  const relay = fakeSponsor();
  const { chain, quote } = await contractOwnedQuote(relay.sponsor);

  // #when entries with another nonce, another signer, another call, or the wrong count are submitted
  const statuses = [];
  for (const auth of [[signedEntry("pay_out", { nonce: 6n })], [signedEntry("pay_out", { signer: VAULT })], [signedEntry("borrow")], []])
    statuses.push((await refusal(submitPayment(sql, chain, { quote: quote.id, auth }, NOW)))[0]);

  // #then each is refused and nothing went to the relay
  assert.deepEqual([statuses, relay.asked.length], [[422, 422, 422, 400], 0]);
});

test("a payment the relay refuses before recording leaves the quote open to try again", async () => {
  // #given a prepared payment whose first relay attempt fails in simulation
  const refusing = fakeSponsor("refused before");
  const { chain, quote } = await contractOwnedQuote(refusing.sponsor);
  const [status] = await refusal(submitPayment(sql, chain, { quote: quote.id, auth: [signedEntry("pay_out")] }, NOW));

  // #when the quote is read
  // #then it was refused with the network's reason and nothing used the quote
  assert.deepEqual([status, (await findQuote(sql, quote.id))!.usedAt], [422, null]);
});

test("a payment recorded and then not accepted by the network is reported refused", async () => {
  // #given a prepared payment whose relay records it and then can't get it accepted
  const relay = fakeSponsor("not accepted");
  const { chain, quote } = await contractOwnedQuote(relay.sponsor);

  // #when the signed entry is submitted
  const paid = await submitPayment(sql, chain, { quote: quote.id, auth: [signedEntry("pay_out")] }, NOW);

  // #then the transfer exists for the worker to settle, and the reply says it was refused
  assert.equal(paid.sent, "refused");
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

test("a payment the relay couldn't see land is reported unconfirmed, not sent", async () => {
  // #given a relay the network never answered
  const relay = fakeSponsor("pending");
  const { chain, quote } = await contractOwnedQuote(relay.sponsor);

  // #when the signed entry is submitted
  const paid = await submitPayment(sql, chain, { quote: quote.id, auth: [signedEntry("pay_out")] }, NOW);

  // #then the reply says so
  assert.equal(paid.sent, "unconfirmed");
});

test("a payment to an address whose capital letters fail its checksum is refused, not rewritten", async () => {
  // #given a recipient with one letter's case changed
  const { chain } = fakeChain(60_000_000n);

  // #when it's quoted
  const [, message] = await refusal(createQuote(sql, chain, { ...request, recipient: "0x8Ba1f109551bd432803012645ac136ddd64dba72" }, NOW));

  // #then it's refused naming the checksum
  assert.match(message, /don't match its checksum/);
});
