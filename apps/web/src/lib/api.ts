const BASE = (import.meta.env.VITE_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

/** A file the API serves directly, such as an invoice's PDF, for a plain link to download. */
export const fileUrl = (path: string): string => `${BASE}${path}`;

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
  payUpTo: string;
  health: string | null;
  minHealth: string;
  borrowRateYearly: string;
  collateral: { asset: string; symbol: string; amount: string; price: string; value: string }[];
  collateralValue: string;
  inTransit: { out: string; in: string; count: number };
  creditBlockers: string[];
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
  speed: "fast" | "standard";
  state: TransferState;
  funds: FundsState;
  problem: string | null;
  recipient: string;
  sent: string | null;
  delivered: string | null;
  fee: string | null;
  transactions: { burn: ChainTransaction; mint: ChainTransaction | null; allocation: ChainTransaction | null };
  /** Stellar units, seven decimals, as the vault reported them. */
  allocation: { received: string; repaid: string; reserved: string; released: string } | null;
  paymentsInAllocation: number;
  timeline: { state: TransferState; at: string }[];
}

export interface ActivityItem extends Receipt {
  createdAt: string;
  invoice: { id: string; title: string } | null;
}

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

export type PlanKind = "cash" | "cash_and_credit" | "credit";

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
  signatures: number;
}

export interface Quote {
  id: string;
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
  stellar: { healthy: boolean };
  worker: { lastStepAt: string | null };
  demoPayer: { available: boolean; perPayment: string; leftToday: string };
}

export interface Checkout {
  chainId: number;
  usdc: string;
  amount: string;
  /** The invoice amount plus Circle's fee at most: what leaves the payer's wallet. */
  send: string;
  maxFee: string;
  speed: "fast" | "standard";
  calls: { to: `0x${string}`; data: `0x${string}` }[];
}
