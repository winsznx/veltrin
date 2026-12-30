import type { ContextRule } from "../../../../packages/chains/src/account-rules.ts";

const BASE = (import.meta.env.VITE_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

/** A file the API serves directly, such as an invoice's PDF, for a plain link to download. */
export const fileUrl = (path: string): string => `${BASE}${path}`;

/** Where Veltrin's fee relay takes a smart account's signed call, in the form smart-account-kit posts to. */
export const RELAY_URL = `${BASE}/relay`;

/** A refusal from the API, with the plain sentence it gave and the HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, { ...init, headers: { accept: "application/json", ...init?.headers } });
  } catch {
    throw new ApiError(0, "Veltrin's server can't be reached. Check your connection and try again.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body === "object" && body !== null && "error" in body ? String(body.error) : `the server answered ${response.status}`;
    throw new ApiError(response.status, message.charAt(0).toUpperCase() + message.slice(1));
  }
  return body as T;
}

export const api = {
  get: <T>(path: string): Promise<T> => request<T>(path),
  post: <T>(path: string, body: unknown = {}): Promise<T> =>
    request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
};

export type FundsState = "unconfirmed" | "not_sent" | "in_transit" | "delivered" | "needs_attention";
export type TransferState =
  | "SOURCE_SUBMITTING"
  | "SOURCE_UNKNOWN"
  | "SOURCE_REJECTED"
  | "ATTESTATION_PENDING"
  | "ATTESTED"
  | "DESTINATION_SUBMITTING"
  | "DELIVERY_CONFIRMED"
  | "ALLOCATING"
  | "RECONCILED"
  | "ACTION_REQUIRED";

export interface FeedComparison {
  source: string;
  ageSeconds: number | null;
  fresh: boolean;
  gapBps: number | null;
}

export interface PriceCheck {
  checkedAt: number;
  ok: boolean;
  blockers: string[];
  assets: { asset: string; symbol: string; poolAgeSeconds: number | null; feeds: FeedComparison[]; blockers: string[] }[];
}

export interface Rule {
  repayBps: number;
  reserveBps: number;
  maxRepay: string;
}

/** One reading of a vault. Amounts are exact decimal strings in USDC unless named otherwise. */
export interface Position {
  vault: string;
  owner: string;
  checkedAt: string;
  paused: boolean;
  rule: Rule | null;
  cash: string;
  reserve: string;
  debt: string;
  credit: string;
  /** What the Blend pool can still lend to everyone together. */
  poolFree: string;
  /** Which of the two stops `credit` being higher. */
  creditLimitedBy: "pool" | "collateral";
  /** Cash and usable credit together. Circle's fee for the payment comes out of it. */
  payUpTo: string;
  /** Null with no debt, or while the pool's oracle has no price to measure a debt by. */
  health: string | null;
  minHealth: string;
  borrowRateYearly: string;
  /** A price or value is null while the pool's oracle has no price for the asset. */
  collateral: { asset: string; symbol: string; amount: string; price: string | null; value: string | null }[];
  collateralValue: string | null;
  inTransit: { out: string; in: string; count: number };
  creditBlockers: string[];
  /** A liquidation auction is open on the vault, so the pool refuses everything the vault submits to it. */
  liquidating: boolean;
  prices: PriceCheck;
}

export interface ChainTransaction {
  chain: string;
  hash: string;
  url: string;
}

export interface Receipt {
  id: string;
  direction: "in" | "out";
  /** The owner paid without the app, and the worker found the payout in the vault's events. */
  madeOutsideApp: boolean;
  /** When the worker found a payout made outside the app and began following it. */
  followedAt: string | null;
  /** The EVM side of the payment: where a payout landed, or where income came from. */
  chain: { key: string; name: string } | null;
  speed: "fast" | "standard";
  state: TransferState;
  funds: FundsState;
  problem: string | null;
  /** Why delivered income isn't split yet and what fixes it. */
  splitWarning: string | null;
  recipient: string;
  sent: string | null;
  delivered: string | null;
  fee: string | null;
  transactions: { burn: ChainTransaction; mint: ChainTransaction | null; allocation: ChainTransaction | null };
  /** Stellar units, seven decimals, as the vault reported them. */
  allocation: { received: string; repaid: string; reserved: string; released: string } | null;
  paymentsInAllocation: number;
  timeline: { state: TransferState; at: string }[];
  /** The schedule run this payout paid, if a schedule made it. */
  scheduled?: { schedule: string; dueOn: string; memo: string; everyDays: number } | null;
}

/** A chain from the registry. A direction is offered only once a real transfer on it is in evidence/. */
export interface Chain {
  key: string;
  name: string;
  domain: number;
  chainId: number;
  rpcUrl: string;
  usdc: string;
  explorer: string;
  /** What the chain's gas is paid in: ETH on the Sepolias, POL on Polygon PoS Amoy. */
  gas: { name: string; symbol: string; decimals: number };
  /** Where to get test gas for free. */
  gasFaucet: string;
  payout: boolean;
  income: boolean;
  evidence: { payout: string | null; income: string | null };
}

export type RunStatus = "ready" | "paying" | "paid" | "needs_attention" | "skipped" | "limit_reached";

/** An automatic repayment on a vault a passkey account owns, repaid by Veltrin's scheduler under the account's own rule. */
export interface RepayRule {
  id: string;
  vault: string;
  wallet: string;
  cap: string;
  periodSeconds: number;
  ruleId: number | null;
  /** asked: saved, not yet on chain. live: the chain shows it. removed: the account took it out. */
  status: "asked" | "live" | "removed";
  /** Newest first. */
  repayments: { tx: string; amount: string; sentAt: string; status: "sent" | "landed" | "failed"; ledger: number | null }[];
}

export interface RepayRuleReading {
  /** Whether this server runs automatic repayment at all. */
  offered: boolean;
  rule: RepayRule | null;
}

export interface Schedule {
  id: string;
  vault: string;
  destination: string;
  destinationChain: string;
  recipient: string;
  amount: string;
  everyDays: number;
  startsOn: string;
  endsOn: string | null;
  /** Who signs each run: the vault's owner, or Veltrin's scheduler key under the rule a passkey account added. */
  signedBy: "owner" | "veltrin_scheduler";
  /** For a passkey account's schedule: the account rule Veltrin's scheduler key pays under. */
  rule?: { ruleId: number | null; maxBurn: string; maxFee: string; periodSeconds: number } | null;
  maxTotal: string;
  claimedTotal: string;
  funding: string;
  allowCredit: boolean;
  memo: string;
  missedRuns: string;
  /** The due date of the run that can be paid now, if any. */
  open: string | null;
  runs: { dueOn: string; status: RunStatus; quote: string | null; transfer: string | null }[];
  upcoming: string[];
  /** False until the vault's owner signs for it. Unconfirmed schedules aren't listed. */
  confirmed: boolean;
  createdAt: string;
}

/** A payment the app made or registered. Its row opens the receipt. */
export interface TransferActivity extends Receipt {
  kind: "transfer";
  createdAt: string;
  invoice: { id: string; title: string } | null;
}

/** A payout the vault published to a chain the worker can't follow. Only the burn is known. */
export interface PayoutActivity {
  kind: "payout";
  id: string;
  madeOutsideApp: true;
  createdAt: string;
  direction: "out";
  chain: { key: string; name: string } | null;
  recipient: string;
  sent: string;
  borrowed: string;
  sold: string;
  transaction: ChainTransaction;
}

/** A call to the vault that reached the ledger and failed. */
export interface RefusalActivity {
  kind: "refusal";
  id: string;
  madeOutsideApp: true;
  createdAt: string;
  call: string;
  signer: string;
  byOwner: boolean;
  result: string;
  transaction: ChainTransaction;
}

export type ActivityItem = TransferActivity | PayoutActivity | RefusalActivity;

export const isTransfer = (item: ActivityItem): item is TransferActivity => item.kind === "transfer";

/** Which way money moved, or null for a refused call, which moved none. */
export const directionOf = (item: ActivityItem): "in" | "out" | null => (item.kind === "refusal" ? null : item.direction);

export type InvoiceStatus = "not_open" | "open" | "paying" | "partly_paid" | "paid";

export interface Invoice {
  id: string;
  vault: string;
  title: string;
  amount: string;
  dueOn: string | null;
  createdAt: string;
  collection: string;
  network: string;
  destination: string;
  status: InvoiceStatus;
  received: string;
  /** Why a payment that arrived isn't split yet and what fixes it. */
  splitWarning: string | null;
  payments: { transfer: string; state: TransferState; funds: FundsState; sent: string | null; delivered: string | null; createdAt: string }[];
}

/** A transaction the API built for the owner's wallet to sign, then relay through POST /transactions. */
export interface Prepared {
  label: string;
  signer: string;
  transaction: string;
  hash: string;
  validUntil: string;
}

export interface Relayed {
  label: string;
  hash: string;
  ledger: number | null;
  confirmed: boolean;
}

/**
 * A call the API built for a smart account to sign: the host function and the account's unsigned
 * auth entries, each base64 XDR. The owner signs the entries and Veltrin's fee relay sends the call.
 */
export interface ForSigners {
  label: string;
  signer: string;
  func: string;
  auth: string[];
}

export const isForSigners = (built: Prepared | ForSigners): built is ForSigners => "func" in built;

/** What Veltrin's vault policy holds for one rule on a smart account, read from the policy contract. */
export interface RuleLimits {
  kind: "repay" | "pay_out";
  vault: string;
  /** In USDC, per period. */
  cap: string;
  periodSeconds: number;
  notBefore: string;
  scheduler: { verifier: string; publicKey: string };
  payout: { recipient: string; domain: number; maxFee: string } | null;
  lastPaid: string | null;
}

export type AccountRule = ContextRule & { limits: RuleLimits | null };

/** A smart account's rules as the chain holds them now. */
export interface AccountRules {
  account: string;
  rules: AccountRule[];
}

/** Why Veltrin won't send starter XLM to an account now: no fee account, not testnet, not made on /start, the day's cap, or the fee account's floor. */
export type StarterBlock = "off" | "network" | "account" | "day" | "floor";

/** The testnet XLM Veltrin's fee account sends once to each passkey account made on /start. */
export interface StarterStatus {
  /** XLM each account is sent, as a decimal. */
  amount: string;
  sent: { tx: string | null; bookedAt: string; landed: boolean; ledger: number | null } | null;
  /** Set when nothing was sent and asking now would be refused. */
  blocked: StarterBlock | null;
}

export type PlanKind = "cash" | "cash_and_credit" | "credit" | "sell" | "sell_and_credit";

export interface Plan {
  kind: PlanKind;
  feasible: boolean;
  reasons: string[];
  cashUsed: string;
  borrowed: string;
  cashAfter: string;
  debtBefore: string;
  debtAfter: string;
  healthBefore: string | null;
  healthAfter: string | null;
  borrowRateYearly: string | null;
  estimatedDailyInterest: string;
  /** What a sale plan sells from the vault's collateral, Stellar units with seven decimals. */
  sold: { asset: string; symbol: string; amount: string; expected: string; minimum: string } | null;
  /** USDC the sale gives up against the oracle price: the pair's fee and price impact. Null while the oracle has no price. */
  saleCost: string | null;
  collateralBefore: string;
  collateralAfter: string;
  signatures: number;
}

export interface Quote {
  id: string;
  /** The schedule run this quote pays, if it pays one. */
  run: { schedule: string; dueOn: string; memo: string } | null;
  vault: string;
  owner: string;
  recipient: string;
  destination: string;
  destinationChain: string;
  validUntil: string;
  recipientGetsAtLeast: string;
  burn: string;
  maxFee: string;
  plans: Plan[];
  recommended: PlanKind | null;
  constraints: { allowBorrow: boolean; keepCash: string; maxDebt: string | null; minHealth: string; objective: string };
  prices: PriceCheck;
  /** Every settled payout to this chain, timed by the worker. Null before the first. */
  measuredDeliverySeconds: { fastestSeconds: number; slowestSeconds: number; runs: number } | null;
  chosenPlan: PlanKind | null;
  transfer: string | null;
}

export interface Status {
  ready: boolean;
  database: { healthy: boolean };
  stellar: { healthy: boolean; ledger?: number; ledgerAgeSeconds?: number };
  /** The last step may be the API's own, so only a check-in says the worker runs. Null if none ever checked in. */
  worker: { lastStepAt: string | null; checkedInSecondsAgo: number | null };
  demoPayer: { available: boolean; perPayment: string; perVault: string; leftToday: string };
  /** The account Veltrin pays network fees from on testnet, or null when the relay is off. */
  feePayer: {
    account: string;
    balanceXlm: string | null;
    lastDay: { transactions: number; feesXlm: string };
    starter: { perAccountXlm: string; perDayXlm: string; floorXlm: string; lastDay: { accounts: number; xlm: string } };
  } | null;
}

export interface Checkout {
  chainId: number;
  usdc: string;
  amount: string;
  /** The invoice amount plus Circle's fee at most: what leaves the payer's wallet. */
  send: string;
  maxFee: string;
  speed: "fast" | "standard";
  /** How long delivery usually takes at that speed from this chain, in words. */
  landsIn: string;
  calls: { to: `0x${string}`; data: `0x${string}` }[];
}
