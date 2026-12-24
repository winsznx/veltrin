import { StrKey } from "@stellar/stellar-sdk";
import { getAddress, isAddress } from "viem";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import { POOL_MIN_HEALTH } from "@veltrin/domain/blend";
import { planFunding, type Constraints, type FundingPlan, type Objective, type Plan, type PlanKind, type Situation } from "@veltrin/domain/planner";
import type { PriceCheck } from "@veltrin/domain/prices";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import { choosePlan, findQuote, linkTransfer, saveQuote, useQuote, type Quote } from "@veltrin/store/quotes";
import { register } from "@veltrin/store/transfers";

const STELLAR_DECIMALS = 7;
const CCTP_DECIMALS = 6;
const HEALTH_DECIMALS = 7;
const STELLAR_UNITS_PER_CCTP_UNIT = 10n;
const QUOTE_VALID_MS = 2 * 60_000;
const DEFAULT_MIN_HEALTH = "1.25";
const MAX_PAYMENT = 1_000_000n * 1_000_000n;
const OBJECTIVES: Objective[] = ["lowest_cost", "keep_cash", "no_debt"];

/** Five normal payouts to Base Sepolia, burn to mint: G0.3 runs 1 to 3 and the two settlement runs. */
const MEASURED_PAYOUT = { fastestSeconds: 11.2, slowestSeconds: 15.2, runs: 5 };

/** The vault call a plan becomes. Amounts in Stellar units. */
export interface VaultCall {
  method: "pay_out" | "borrow_and_pay_out";
  borrow: bigint;
  payout: { amount: bigint; maxFee: bigint; recipient: `0x${string}` };
}

export interface VaultReading {
  owner: string;
  situation: Situation;
  prices: PriceCheck;
}

/** Everything the payment routes need from the chains, so they can be tested without one. */
export interface PaymentChain {
  readVault(vault: string): Promise<VaultReading>;
  /** Simulates the call as `owner` and returns the unsigned transaction. Throws if it would fail. */
  build(owner: string, vault: string, call: VaultCall, validUntil: Date): Promise<{ transaction: string; hash: string }>;
  verify(transaction: string, hash: string, owner: string): string | null;
  send(transaction: string): Promise<void>;
}

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const refuse = (message: string, status = 400): never => {
  throw new RequestError(status, message);
};

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse("the body must be a JSON object");
  return value as Record<string, unknown>;
}

function text(body: Record<string, unknown>, field: string, fallback?: string): string {
  const value = body[field] ?? fallback;
  if (typeof value !== "string") return refuse(`${field} must be a string`);
  return value;
}

function amount(body: Record<string, unknown>, field: string, decimals: number, fallback?: string): bigint {
  try {
    return parseUnits(text(body, field, fallback), decimals);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    return refuse(`${field}: ${(error as Error).message}`);
  }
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
    signatures: 1,
  };
}

/** What the owner reviews. Every amount is exact decimal text in USDC. */
function showQuote(quote: Quote) {
  const { funding, constraints, prices } = quote.body as ReturnType<typeof quoteBody>;
  return {
    id: quote.id,
    vault: quote.vault,
    owner: quote.owner,
    recipient: quote.recipient,
    destination: "Base Sepolia",
    validUntil: quote.validUntil.toISOString(),
    recipientGetsAtLeast: formatUnits(quote.net, CCTP_DECIMALS),
    burn: funding.burn,
    maxFee: funding.maxFee,
    plans: funding.plans,
    recommended: funding.recommended,
    constraints,
    prices,
    measuredDeliverySeconds: MEASURED_PAYOUT,
    chosenPlan: quote.chosenPlan,
    transfer: quote.transferId,
  };
}

function quoteBody(funding: FundingPlan, constraints: Constraints, prices: PriceCheck) {
  return {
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

export async function createQuote(sql: Database, chain: PaymentChain, input: unknown, now = Date.now()) {
  const body = record(input);
  const vault = text(body, "vault");
  if (!StrKey.isValidContract(vault)) refuse("vault must be a contract address");
  const recipient = text(body, "recipient");
  if (!isAddress(recipient, { strict: false })) refuse("recipient must be an EVM address");
  const net = amount(body, "amount", CCTP_DECIMALS);
  if (net <= 0n || net > MAX_PAYMENT) refuse("amount must be above zero and at most 1,000,000 USDC");
  const constraints = readConstraints(body);

  const reading = await chain.readVault(vault);
  const funding = planFunding(net, { ...reading.situation, creditBlockers: reading.prices.blockers }, constraints);
  const quote = await saveQuote(sql, {
    vault,
    owner: reading.owner,
    recipient: getAddress(recipient),
    net,
    body: quoteBody(funding, constraints, reading.prices),
    validUntil: new Date(now + QUOTE_VALID_MS),
  });
  return showQuote(quote);
}

export async function getQuote(sql: Database, id: string) {
  const quote = await findQuote(sql, id);
  return quote ? showQuote(quote) : refuse("no such quote", 404);
}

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
  const call: VaultCall = {
    method: borrow > 0n ? "borrow_and_pay_out" : "pay_out",
    borrow,
    payout: {
      amount: parseUnits(funding.burn, STELLAR_DECIMALS),
      maxFee: parseUnits(funding.maxFee, STELLAR_DECIMALS),
      recipient: quote.recipient as `0x${string}`,
    },
  };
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

/** Accepts the signed transaction only if it is exactly the one prepared, signed by the vault's owner. */
export async function submitPayment(sql: Database, chain: PaymentChain, input: unknown, now = Date.now()) {
  const body = record(input);
  const quote = await liveQuote(sql, text(body, "quote"), now);
  if (!quote.transactionHash) refuse("choose a plan before paying", 409);
  const signed = text(body, "transaction");
  const problem = chain.verify(signed, quote.transactionHash!, quote.owner);
  if (problem) refuse(problem, 422);
  if (!(await useQuote(sql, quote.id, quote.transactionHash!, new Date(now)))) refuse("this quote has already been paid or has expired", 409);

  const { funding } = quote.body as ReturnType<typeof quoteBody>;
  const transfer = await register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: STELLAR.domain,
    destinationDomain: BASE_SEPOLIA.domain,
    sourceTx: quote.transactionHash!,
    sourceValidUntil: quote.validUntil,
    vault: quote.vault,
    recipient: quote.recipient,
    invoice: null,
    amount: parseUnits(funding.burn, STELLAR_DECIMALS) / STELLAR_UNITS_PER_CCTP_UNIT,
  });
  await linkTransfer(sql, quote.id, transfer.id);
  try {
    await chain.send(signed);
  } catch (error) {
    console.error(error);
    // Only an outright refusal proves it was not sent. Anything else may still land, and the worker will find out.
    const refused = error instanceof SubmissionRejected;
    return { transfer: transfer.id, sent: refused ? "refused" : "unconfirmed", problem: (error as Error).message };
  }
  return { transfer: transfer.id, sent: "sent" };
}
