/** The settlement lifecycle of one CCTP transfer, from a submitted burn to a reconciled receipt. */
export const STATES = [
  "SOURCE_SUBMITTING",
  "SOURCE_UNKNOWN",
  "SOURCE_REJECTED",
  "ATTESTATION_PENDING",
  "ATTESTED",
  "DESTINATION_SUBMITTING",
  "DELIVERY_CONFIRMED",
  "ALLOCATING",
  "RECONCILED",
  "ACTION_REQUIRED",
] as const;

export type State = (typeof STATES)[number];

const NEXT: Record<State, readonly State[]> = {
  SOURCE_SUBMITTING: ["SOURCE_UNKNOWN", "SOURCE_REJECTED", "ATTESTATION_PENDING"],
  SOURCE_UNKNOWN: ["SOURCE_REJECTED", "ATTESTATION_PENDING"],
  SOURCE_REJECTED: [],
  ATTESTATION_PENDING: ["ATTESTED", "ACTION_REQUIRED"],
  // Straight to confirmed when somebody else already delivered the message.
  ATTESTED: ["DESTINATION_SUBMITTING", "DELIVERY_CONFIRMED", "ACTION_REQUIRED"],
  // Back to attested only once the earlier submission can no longer land.
  DESTINATION_SUBMITTING: ["ATTESTED", "DELIVERY_CONFIRMED", "ACTION_REQUIRED"],
  DELIVERY_CONFIRMED: ["ALLOCATING", "RECONCILED", "ACTION_REQUIRED"],
  ALLOCATING: ["DELIVERY_CONFIRMED", "RECONCILED", "ACTION_REQUIRED"],
  RECONCILED: [],
  ACTION_REQUIRED: [],
};

export const canMove = (from: State, to: State): boolean => NEXT[from].includes(to);

/** States the worker leaves alone. */
export const SETTLED = STATES.filter((state) => NEXT[state].length === 0);

/**
 * Where the money is, in terms a person can act on. Once the burn is confirmed the
 * funds are in transit: nothing after that point is ever reported as cancelled. A payment whose
 * delivery was proven, so whose `delivered` amount is recorded, reads as delivered for good,
 * whatever happens to its split afterwards.
 */
export type FundsState = "unconfirmed" | "not_sent" | "in_transit" | "delivered" | "needs_attention";

export function fundsState(state: State, delivered: bigint | null = null): FundsState {
  switch (state) {
    case "SOURCE_SUBMITTING":
    case "SOURCE_UNKNOWN":
      return "unconfirmed";
    case "SOURCE_REJECTED":
      return "not_sent";
    case "ATTESTATION_PENDING":
    case "ATTESTED":
    case "DESTINATION_SUBMITTING":
      return "in_transit";
    case "DELIVERY_CONFIRMED":
    case "ALLOCATING":
    case "RECONCILED":
      return "delivered";
    case "ACTION_REQUIRED":
      return delivered === null ? "needs_attention" : "delivered";
  }
}

/** Why the vault refuses to split a delivered payment until its owner acts, as the transfer's problem records it. */
export const SPLIT_BLOCKED = {
  unset: "the vault has no income rule",
  paused: "the vault's income rule is paused",
} as const;

/** A split that failed this often in a row is worth telling the owner about. Fewer is usually a busy RPC. */
const SPLIT_FAILURES_SHOWN = 3;

/** What a transfer's record says about its split. */
export interface SplitRecord {
  state: State;
  invoice: Uint8Array | null;
  delivered: bigint | null;
  problem: string | null;
  failures: number;
}

/** What keeps a delivered payment from being split and what fixes it, or null while nothing does. The payment counts either way. */
export function splitWarning({ state, invoice, delivered, problem, failures }: SplitRecord): string | null {
  if (invoice === null || delivered === null || problem === null) return null;
  if (state !== "DELIVERY_CONFIRMED" && state !== "ALLOCATING") return null;
  const safe = "The payment arrived and counts, and the USDC is safe at the invoice's address.";
  if (problem === SPLIT_BLOCKED.unset) return `${safe} It isn't split yet because ${problem}. Once the owner sets one, the worker splits it within a few minutes.`;
  if (problem === SPLIT_BLOCKED.paused) return `${safe} It isn't split yet because ${problem}. Once the owner resumes it, the worker splits it within a few minutes.`;
  if (failures < SPLIT_FAILURES_SHOWN) return null;
  return `${safe} Splitting it has failed ${failures} times so far, and the worker keeps trying.`;
}
