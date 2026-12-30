import { createHash } from "node:crypto";
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { getAddress, isAddress } from "viem";
import { STELLAR } from "@veltrin/chains/network";
import { evmChain, payoutChains, type EvmChain } from "@veltrin/chains/registry";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import type { VaultCall } from "@veltrin/chains/vault";
import { POOL_MIN_HEALTH } from "@veltrin/domain/blend";
import { planFunding, type Constraints, type FundingPlan, type Objective, type Plan, type PlanKind, type Situation } from "@veltrin/domain/planner";
import type { PriceCheck } from "@veltrin/domain/prices";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import { choosePlan, findQuote, linkTransfer, saveQuote, useQuote, type Quote } from "@veltrin/store/quotes";
import { claimRun, releaseRun } from "@veltrin/store/schedules";
import { ConflictError, deliveryTimes, register, type NewTransfer, type Transfer } from "@veltrin/store/transfers";
import { runToQuote } from "./schedules.ts";

const STELLAR_DECIMALS = 7;
const CCTP_DECIMALS = 6;
const HEALTH_DECIMALS = 7;
const STELLAR_UNITS_PER_CCTP_UNIT = 10n;
const QUOTE_VALID_MS = 2 * 60_000;
const DEFAULT_MIN_HEALTH = "1.25";
const MAX_PAYMENT = 1_000_000n * 1_000_000n;
const OBJECTIVES: Objective[] = ["lowest_cost", "keep_cash", "no_debt", "keep_holdings"];
const DEFAULT_DESTINATION = "base-sepolia";

export type { VaultCall };

export interface VaultReading {
  owner: string;
  situation: Situation;
  prices: PriceCheck;
}

/** A vault's money as Stellar alone holds it, with nothing a payout or a sale would need from elsewhere. */
export type VaultHoldings = Omit<VaultReading, "situation"> & {
  situation: Pick<Situation, "pool" | "positions" | "usdc" | "cash">;
  /** A liquidation auction is open on the vault, so the pool refuses everything the vault submits. */
  liquidating: boolean;
};

/** Everything the payment routes need from the chains, so they can be tested without one. */
export interface PaymentChain {
  /** The vault's owner, read from its config alone. Refuses a contract that isn't a Veltrin vault. */
  ownerOf(vault: string): Promise<string>;
  /** Reads the vault and what paying to `destination` costs. Refuses a contract that isn't a Veltrin vault. */
  readVault(vault: string, destination: EvmChain): Promise<VaultReading>;
  /** Why new credit for this vault should wait, read again now. Empty when it may go ahead. */
  creditBlockers(vault: string): Promise<string[]>;
  /** Simulates the call as `owner` and returns the unsigned transaction. Throws if it would fail. */
  build(owner: string, vault: string, call: VaultCall, validUntil: Date): Promise<{ transaction: string; hash: string }>;
  verify(transaction: string, hash: string, owner: string): string | null;
  /** When a signed transaction's time bound ends, or null if it has none. */
  validUntil(transaction: string): Date | null;
  /** A transaction from `owner` the network can never accept, whose signature stands for agreeing to `digest`. */
  buildConsent(owner: string, digest: Buffer, validUntil: Date): Promise<{ transaction: string; hash: string }>;
  /** Sends, retrying while the network is busy until shortly before `validUntil`. */
  send(transaction: string, validUntil: Date): Promise<void>;
  /** For an owner that is a contract: the call as a host function, with the auth entries it must sign. Throws if it would fail. */
  buildForContract(vault: string, call: VaultCall): Promise<{ func: string; auth: string[] }>;
  /** Veltrin's fee relay, which sends a contract owner's signed call. Unset when the relay is off. */
  sponsor?: Sponsor;
}

/** Sends a signed host function from Veltrin's fee account. `beforeSend` gets its hash and time bound first, and may stop it. */
export type Sponsor = (
  func: xdr.HostFunction,
  auth: xdr.SorobanAuthorizationEntry[],
  beforeSend: (sending: { hash: string; validUntil: Date }) => Promise<void>,
) => Promise<{ data: { hash: string; status: string } }>;

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const refuse = (message: string, status = 400): never => {
  throw new RequestError(status, message);
};

/** Records a burn, refusing one whose hash is already recorded for a different payment. */
export async function registerBurn(sql: Database, input: NewTransfer): Promise<Transfer> {
  try {
    return await register(sql, input);
  } catch (error) {
    if (error instanceof ConflictError) return refuse("that transaction is already recorded for a different payment", 409);
    throw error;
  }
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse("the body must be a JSON object");
  return value as Record<string, unknown>;
}

export function text(body: Record<string, unknown>, field: string, fallback?: string): string {
  const value = body[field] ?? fallback;
  if (typeof value !== "string") return refuse(`${field} must be a string`);
  return value;
}

export function amount(body: Record<string, unknown>, field: string, decimals: number, fallback?: string): bigint {
  try {
    return parseUnits(text(body, field, fallback), decimals);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return refuse(`${field}: ${(error as Error).message}`);
  }
}

/** The recipient's address, checksummed. Mixed capitals carry a checksum, and a wrong one means a mistyped address. */
export function readRecipient(body: Record<string, unknown>): `0x${string}` {
  const recipient = text(body, "recipient");
  if (!isAddress(recipient, { strict: false })) return refuse("recipient must be an EVM address");
  const mixed = /[a-f]/.test(recipient.slice(2)) && /[A-F]/.test(recipient.slice(2));
  if (mixed && !isAddress(recipient)) return refuse("recipient's capital letters don't match its checksum. Copy the address again in full");
  return getAddress(recipient);
}

function readConstraints(body: Record<string, unknown>): Constraints {
  const objective = text(body, "objective", "lowest_cost") as Objective;
  if (!OBJECTIVES.includes(objective)) refuse(`objective must be one of ${OBJECTIVES.join(", ")}`);
  const allowBorrow = body.allowBorrow ?? false;
  if (typeof allowBorrow !== "boolean") refuse("allowBorrow must be true or false");
  const minHealth = amount(body, "minHealth", HEALTH_DECIMALS, DEFAULT_MIN_HEALTH);
  if (minHealth <= POOL_MIN_HEALTH) refuse("minHealth must be above the pool's own minimum of 1.0000100");
  return {
    allowBorrow: allowBorrow as boolean,
    keepCash: amount(body, "keepCash", STELLAR_DECIMALS, "0"),
    maxDebt: body.maxDebt === undefined ? null : amount(body, "maxDebt", STELLAR_DECIMALS),
    minHealth,
    objective,
  };
}

const stellar = (units: bigint) => formatUnits(units, STELLAR_DECIMALS);
const ratio = (value: bigint | null) => (value === null ? null : formatUnits(value, HEALTH_DECIMALS));

const sold = (plan: Plan) =>
  plan.sold && {
    asset: plan.sold.asset,
    symbol: plan.sold.asset === STELLAR.xlm ? "XLM" : plan.sold.asset,
    amount: stellar(plan.sold.amount),
    expected: stellar(plan.sold.expected),
    minimum: stellar(plan.sold.minimum),
  };

function showPlan(plan: Plan) {
  return {
    kind: plan.kind,
    feasible: plan.feasible,
    reasons: plan.reasons,
    cashUsed: stellar(plan.cashUsed),
    borrowed: stellar(plan.borrowed),
    cashAfter: stellar(plan.cashAfter),
    debtBefore: stellar(plan.debtBefore),
    debtAfter: stellar(plan.debtAfter),
    healthBefore: ratio(plan.healthBefore),
    healthAfter: ratio(plan.healthAfter),
    borrowRateYearly: ratio(plan.borrowRate),
    estimatedDailyInterest: stellar(plan.dailyInterest),
    sold: sold(plan),
    saleCost: plan.saleCost === null ? null : stellar(plan.saleCost),
    collateralBefore: stellar(plan.collateralBefore),
    collateralAfter: stellar(plan.collateralAfter),
    signatures: 1,
  };
}

/** What the owner reviews. Every amount is exact decimal text in USDC. */
function showQuote(quote: Quote, measured: Awaited<ReturnType<typeof deliveryTimes>>) {
  const { funding, constraints, prices, destination, run } = quote.body as ReturnType<typeof quoteBody>;
  return {
    id: quote.id,
    run: run ?? null,
    vault: quote.vault,
    owner: quote.owner,
    recipient: quote.recipient,
    destination: evmChain(destination)?.name ?? destination,
    destinationChain: destination,
    validUntil: quote.validUntil.toISOString(),
    recipientGetsAtLeast: formatUnits(quote.net, CCTP_DECIMALS),
    burn: funding.burn,
    maxFee: funding.maxFee,
    plans: funding.plans,
    recommended: funding.recommended,
    constraints,
    prices,
    /** Every payout to this chain the worker has settled, from registration to the mint it confirmed. Null before the first. */
    measuredDeliverySeconds: measured,
    chosenPlan: quote.chosenPlan,
    transfer: quote.transferId,
  };
}

/** The schedule run a quote pays, if it pays one. */
interface QuotedRun {
  schedule: string;
  dueOn: string;
  memo: string;
}

function quoteBody(funding: FundingPlan, constraints: Constraints, prices: PriceCheck, destination: EvmChain, run: QuotedRun | null) {
  return {
    destination: destination.key,
    run,
    funding: {
      burn: stellar(funding.burn),
      maxFee: stellar(funding.maxFee),
      recommended: funding.recommended,
      plans: funding.plans.map(showPlan),
    },
    constraints: {
      ...constraints,
      keepCash: stellar(constraints.keepCash),
      maxDebt: constraints.maxDebt === null ? null : stellar(constraints.maxDebt),
      minHealth: ratio(constraints.minHealth),
    },
    prices,
  };
}

/**
 * A quote for one payment. With `schedule`, it pays that schedule's open run: the schedule sets the
 * vault, recipient, amount and chain, and a schedule that didn't opt in to credit pays from cash.
 */
export async function createQuote(sql: Database, chain: PaymentChain, input: unknown, now = Date.now()) {
  const given = record(input);
  const scheduled = given.schedule === undefined ? null : await runToQuote(sql, text(given, "schedule"), now);
  const body = scheduled
    ? {
        ...given,
        vault: scheduled.schedule.vault,
        recipient: scheduled.schedule.recipient,
        amount: formatUnits(scheduled.schedule.amount, CCTP_DECIMALS),
        destination: scheduled.schedule.destination,
        allowBorrow: scheduled.schedule.allowCredit,
        objective: scheduled.schedule.allowCredit ? (given.objective ?? "lowest_cost") : "keep_holdings",
      }
    : given;
  const run = scheduled && { schedule: scheduled.schedule.id, dueOn: scheduled.dueOn, memo: scheduled.schedule.memo };
  const vault = text(body, "vault");
  if (!StrKey.isValidContract(vault)) refuse("vault must be a contract address");
  const recipient = readRecipient(body);
  const net = amount(body, "amount", CCTP_DECIMALS);
  if (net <= 0n || net > MAX_PAYMENT) refuse("amount must be above zero and at most 1,000,000 USDC");
  const constraints = readConstraints(body);
  const destination = evmChain(text(body, "destination", DEFAULT_DESTINATION)) ?? refuse("destination must be a chain key such as base-sepolia");
  if (!payoutChains().includes(destination)) refuse(`payouts to ${destination.name} aren't offered: none has been proven yet`);

  const reading = await chain.readVault(vault, destination);
  // A contract owner signs auth entries, not a transaction, so only the fee relay can send its payment.
  if (StrKey.isValidContract(reading.owner) && !chain.sponsor) refuse("this vault's owner is a contract, and this server isn't paying network fees to send its payment", 422);
  const funding = planFunding(net, { ...reading.situation, creditBlockers: reading.prices.blockers }, constraints);
  const quote = await saveQuote(sql, {
    vault,
    owner: reading.owner,
    recipient,
    net,
    body: quoteBody(funding, constraints, reading.prices, destination, run),
    validUntil: new Date(now + QUOTE_VALID_MS),
  });
  return showQuote(quote, await deliveryTimes(sql, destination.domain));
}

export async function getQuote(sql: Database, id: string) {
  const quote = (await findQuote(sql, id)) ?? refuse("no such quote", 404);
  const { destination } = quote.body as ReturnType<typeof quoteBody>;
  return showQuote(quote, await deliveryTimes(sql, evmChain(destination)?.domain ?? -1));
}

const destinationOf = (quote: Quote): EvmChain => {
  const { destination } = quote.body as ReturnType<typeof quoteBody>;
  return evmChain(destination) ?? refuse(`the quote names an unknown chain ${destination}`, 500);
};

async function liveQuote(sql: Database, id: string, now: number): Promise<Quote> {
  const quote = (await findQuote(sql, id)) ?? refuse("no such quote", 404);
  if (quote.validUntil.getTime() <= now) refuse("the quote has expired. Ask for a new one", 409);
  return quote;
}

/** Turns the owner's chosen plan into the one transaction they will sign. */
export async function prepareTransaction(sql: Database, chain: PaymentChain, id: string, input: unknown, now = Date.now()) {
  const kind = text(record(input), "plan") as PlanKind;
  const quote = await liveQuote(sql, id, now);
  if (quote.chosenPlan) refuse(`this quote is already fixed to the ${quote.chosenPlan} plan`, 409);
  const { funding } = quote.body as ReturnType<typeof quoteBody>;
  const plan = funding.plans.find((candidate) => candidate.kind === kind) ?? refuse("no such plan");
  if (!plan.feasible) refuse(`that plan cannot be used: ${plan.reasons.join("; ")}`, 409);

  const borrow = parseUnits(plan.borrowed, STELLAR_DECIMALS);
  const sale = plan.sold && {
    asset: plan.sold.asset,
    amount: parseUnits(plan.sold.amount, STELLAR_DECIMALS),
    minimum: parseUnits(plan.sold.minimum, STELLAR_DECIMALS),
  };
  const call: VaultCall = {
    method: sale ? "sell_and_pay_out" : borrow > 0n ? "borrow_and_pay_out" : "pay_out",
    borrow,
    sale,
    payout: {
      amount: parseUnits(funding.burn, STELLAR_DECIMALS),
      maxFee: parseUnits(funding.maxFee, STELLAR_DECIMALS),
      domain: destinationOf(quote).domain,
      recipient: quote.recipient as `0x${string}`,
    },
  };
  if (StrKey.isValidContract(quote.owner)) return prepareForContract(sql, chain, quote, kind, call, now);
  let built;
  try {
    built = await chain.build(quote.owner, quote.vault, call, quote.validUntil);
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this payment now. Ask for a new quote", 409);
  }
  if (!(await choosePlan(sql, id, kind, built.transaction, built.hash, new Date(now)))) refuse("the quote changed or expired", 409);
  return { quote: id, plan: kind, transaction: built.transaction, hash: built.hash, validUntil: quote.validUntil.toISOString() };
}

/** The call a contract owner signs: a host function and its auth entries, kept as the quote's transaction. */
async function prepareForContract(sql: Database, chain: PaymentChain, quote: Quote, kind: PlanKind, call: VaultCall, now: number) {
  let built;
  try {
    built = await chain.buildForContract(quote.vault, call);
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this payment now. Ask for a new quote", 409);
  }
  const prepared = JSON.stringify(built);
  const digest = createHash("sha256").update(`${quote.id}\n${prepared}`).digest("hex");
  if (!(await choosePlan(sql, quote.id, kind, prepared, digest, new Date(now)))) refuse("the quote changed or expired", 409);
  return { quote: quote.id, plan: kind, transaction: null, hash: digest, func: built.func, auth: built.auth, validUntil: quote.validUntil.toISOString() };
}

const signedAddress = ({ credentials }: xdr.SorobanAuthorizationEntry) =>
  credentials.type === "sorobanCredentialsAddress" ? credentials.address : credentials.type === "sorobanCredentialsAddressV2" ? credentials.addressV2 : null;

/**
 * The owner's signed auth entries, only if each is the one prepared, for the same invocation and
 * nonce, signed by the owner's address. The network checks the signatures when it simulates them.
 */
export function readSignedAuth(prepared: string[], given: unknown, owner: string): xdr.SorobanAuthorizationEntry[] {
  if (!Array.isArray(given) || given.length !== prepared.length || !given.every((entry) => typeof entry === "string"))
    refuse(`auth must be the ${prepared.length} prepared auth entries, signed`);
  return (given as string[]).map((entry, index) => {
    let signed;
    try {
      signed = xdr.SorobanAuthorizationEntry.fromXdr(Buffer.from(entry, "base64"));
    } catch {
      return refuse("an auth entry is not valid XDR");
    }
    const expected = xdr.SorobanAuthorizationEntry.fromXdr(Buffer.from(prepared[index]!, "base64"));
    const [mine, theirs] = [signedAddress(expected), signedAddress(signed)];
    if (!mine || !theirs || Address.fromScAddress(theirs.address).toString() !== owner || theirs.nonce !== mine.nonce || !signed.rootInvocation.equals(expected.rootInvocation))
      refuse("an auth entry isn't the one prepared for this payment, signed by the vault's owner", 422);
    return signed;
  });
}

/** Accepts the signed transaction only if it is exactly the one prepared, signed by the vault's owner. */
export async function submitPayment(sql: Database, chain: PaymentChain, input: unknown, now = Date.now()) {
  const body = record(input);
  const quote = await liveQuote(sql, text(body, "quote"), now);
  if (!quote.transactionHash) refuse("choose a plan before paying", 409);
  if (StrKey.isValidContract(quote.owner)) return submitForContract(sql, chain, quote, body, now);
  const signed = text(body, "transaction");
  const problem = chain.verify(signed, quote.transactionHash!, quote.owner);
  if (problem) refuse(problem, 422);

  const { transfer, run } = await claimPayment(sql, chain, quote, quote.transactionHash!, quote.validUntil, now);
  try {
    await chain.send(signed, quote.validUntil);
  } catch (error) {
    console.error(error);
    // Only an outright refusal proves it was not sent. Anything else may still land, and the worker will find out.
    const refused = error instanceof SubmissionRejected;
    if (refused && run) await releaseRun(sql, quote.id);
    return { transfer: transfer.id, sent: refused ? "refused" : "unconfirmed", problem: (error as Error).message };
  }
  return { transfer: transfer.id, sent: "sent" };
}

/** Sends a contract owner's signed call through the fee relay, recording the burn under the relayed transaction's hash first. */
async function submitForContract(sql: Database, chain: PaymentChain, quote: Quote, body: Record<string, unknown>, now: number) {
  const sponsor = chain.sponsor ?? refuse("this server isn't paying network fees, so a contract owner's payment can't be sent", 503);
  const prepared = JSON.parse(quote.transaction ?? "{}") as { func: string; auth: string[] };
  const auth = readSignedAuth(prepared.auth, body.auth, quote.owner);
  let claimed: Awaited<ReturnType<typeof claimPayment>> | undefined;
  let relayed;
  try {
    relayed = await sponsor(xdr.HostFunction.fromXdr(Buffer.from(prepared.func, "base64")), auth, async ({ hash, validUntil }) => {
      claimed = await claimPayment(sql, chain, quote, hash, validUntil, now);
    });
  } catch (error) {
    if (!claimed) throw error;
    console.error(error);
    // Not accepted means not sent. Anything else may still land, and the worker will find out.
    const refused = error instanceof RequestError && error.status === 502;
    if (refused && claimed.run) await releaseRun(sql, quote.id);
    return { transfer: claimed.transfer.id, sent: refused ? "refused" : "unconfirmed", problem: (error as Error).message };
  }
  return { transfer: claimed!.transfer.id, sent: relayed.data.status === "PENDING" ? "unconfirmed" : "sent" };
}

/** Uses the quote and records its burn as `sourceTx`, after the last checks that can still stop it. */
async function claimPayment(sql: Database, chain: PaymentChain, quote: Quote, sourceTx: string, sourceValidUntil: Date, now: number) {
  const { funding } = quote.body as ReturnType<typeof quoteBody>;
  const chosen = funding.plans.find(({ kind }) => kind === quote.chosenPlan);
  // The contract doesn't check prices, so this is the last moment the API can stop credit on a stale one.
  if (chosen && chosen.borrowed !== stellar(0n)) {
    const blockers = await chain.creditBlockers(quote.vault);
    if (blockers.length > 0) refuse(`prices changed since the quote, so this credit can't go ahead: ${blockers.join("; ")}`, 409);
  }
  const { run } = quote.body as ReturnType<typeof quoteBody>;
  if (run && !(await claimRun(sql, run.schedule, run.dueOn, quote.id))) refuse(`the run due on ${run.dueOn} is already being paid by another quote`, 409);
  if (!(await useQuote(sql, quote.id, quote.transactionHash!, new Date(now)))) {
    if (run) await releaseRun(sql, quote.id);
    refuse("this quote has already been paid or has expired", 409);
  }

  const transfer = await registerBurn(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: STELLAR.domain,
    destinationDomain: destinationOf(quote).domain,
    sourceTx,
    sourceValidUntil,
    vault: quote.vault,
    recipient: quote.recipient,
    invoice: null,
    amount: parseUnits(funding.burn, STELLAR_DECIMALS) / STELLAR_UNITS_PER_CCTP_UNIT,
  });
  await linkTransfer(sql, quote.id, transfer.id);
  return { transfer, run };
}
