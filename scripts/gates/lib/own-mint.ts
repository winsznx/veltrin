import { isAddressEqual, type Address, type Hex } from "viem";
import { entryPoint08Address } from "viem/account-abstraction";
import { CIRCLE_FORWARD_HOOK } from "@veltrin/chains/cctp";
import { FORWARD_GRACE_MS } from "../../../apps/worker/src/step.ts";

/** What the gate reads about one delivered payout: its attested message, its mint and its receipt. */
export interface DeliveredPayout {
  /** The hook data in Circle's attested message. */
  hookData: Hex;
  /** Where the mint transaction was sent. */
  mintTo: Address | null;
  /** The EntryPoint's UserOperationEvents in the mint transaction. */
  userOperations: { sender: Address; success: boolean }[];
  /** The receipt's states, in order, from the deployed API. */
  timeline: { state: string; at: string }[];
  madeOutsideApp: boolean;
}

/** `direct` asks nobody to mint it, so the worker does at once. `late` asks Circle's forwarder, which gets its two minutes first. */
export type OwnMintRun = "direct" | "late";

/**
 * Why `payout` is not a mint the worker made itself with its relayer's gasless call, or undefined if it
 * is. The relayer's user operation in the mint shows the worker's own path ran, since CCTP takes each
 * message once. A late run also has to show the worker gave the forwarder its time first.
 */
export function ownMintProblem(payout: DeliveredPayout, relayer: Address, run: OwnMintRun = "direct"): string | undefined {
  const askedForwarder = payout.hookData === CIRCLE_FORWARD_HOOK;
  if (run === "direct" && askedForwarder) return "the payout asked Circle's forwarder to mint it";
  if (run === "late" && !askedForwarder) return "the payout never asked Circle's forwarder, so there was nothing to wait for";
  if (!payout.madeOutsideApp) return "the worker didn't find the payout itself, outside the app";
  if (!payout.timeline.some(({ state }) => state === "DESTINATION_SUBMITTING")) return "the receipt never shows the worker delivering";
  const waited = workerWaitedMs(payout.timeline);
  if (run === "late" && waited < FORWARD_GRACE_MS) return `the worker delivered after ${waited} ms, before the forwarder's two minutes were up`;
  if (payout.mintTo === null || !isAddressEqual(payout.mintTo, entryPoint08Address)) return "the mint didn't go through EntryPoint v0.8";
  const operation = payout.userOperations.find(({ sender }) => isAddressEqual(sender, relayer));
  if (!operation) return `the mint carries no user operation from the relayer ${relayer}`;
  if (!operation.success) return "the relayer's user operation reverted";
  return undefined;
}

/** How long after the burn the worker submitted the mint itself. */
export function workerWaitedMs(timeline: DeliveredPayout["timeline"]): number {
  const [burn] = timeline;
  const submitted = timeline.find(({ state }) => state === "DESTINATION_SUBMITTING");
  return burn && submitted ? Date.parse(submitted.at) - Date.parse(burn.at) : 0;
}
