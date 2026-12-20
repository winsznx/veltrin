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
 * funds are in transit: nothing after that point is ever reported as cancelled.
 */
export type FundsState = "unconfirmed" | "not_sent" | "in_transit" | "delivered" | "needs_attention";

export function fundsState(state: State): FundsState {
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
      return "needs_attention";
  }
}
