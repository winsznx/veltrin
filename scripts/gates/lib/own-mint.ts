import { isAddressEqual, type Address, type Hex } from "viem";
import { entryPoint08Address } from "viem/account-abstraction";
import { CIRCLE_FORWARD_HOOK } from "@veltrin/chains/cctp";

/** What the gate reads about one delivered payout: its attested message, its mint and its receipt. */
export interface DeliveredPayout {
  /** The hook data in Circle's attested message. */
  hookData: Hex;
  /** Where the mint transaction was sent. */
  mintTo: Address | null;
  /** The EntryPoint's UserOperationEvents in the mint transaction. */
  userOperations: { sender: Address; success: boolean }[];
  /** The receipt's states, in order, from the deployed API. */
  timeline: { state: string }[];
  madeOutsideApp: boolean;
}

/**
 * Why `payout` is not a mint the worker made itself with its relayer's gasless call, or undefined if it
 * is. A message that asks no forwarder can only be minted by whoever holds the attestation, so
 * finding the relayer's user operation in its mint shows the worker's own path ran.
 */
export function ownMintProblem(payout: DeliveredPayout, relayer: Address): string | undefined {
  if (payout.hookData === CIRCLE_FORWARD_HOOK) return "the payout asked Circle's forwarder to mint it";
  if (!payout.madeOutsideApp) return "the worker didn't find the payout itself, outside the app";
  if (!payout.timeline.some(({ state }) => state === "DESTINATION_SUBMITTING")) return "the receipt never shows the worker delivering";
  if (payout.mintTo === null || !isAddressEqual(payout.mintTo, entryPoint08Address)) return "the mint didn't go through EntryPoint v0.8";
  const operation = payout.userOperations.find(({ sender }) => isAddressEqual(sender, relayer));
  if (!operation) return `the mint carries no user operation from the relayer ${relayer}`;
  if (!operation.success) return "the relayer's user operation reverted";
  return undefined;
}
