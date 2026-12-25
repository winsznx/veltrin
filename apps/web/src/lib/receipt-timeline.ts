import type { Receipt } from "./api.ts";

/** A payout the worker found more than this long after its burn shows where the worker took it up. */
export const FOLLOWED_LATE_MS = 60_000;

/** How many timeline entries came before the worker took up a payout found late, or null if it wasn't late. */
export function entriesBeforeFollowing(receipt: Pick<Receipt, "followedAt" | "timeline">): number | null {
  const burn = receipt.timeline[0];
  if (!receipt.followedAt || !burn) return null;
  const followed = Date.parse(receipt.followedAt);
  if (followed - Date.parse(burn.at) < FOLLOWED_LATE_MS) return null;
  return receipt.timeline.filter(({ at }) => Date.parse(at) < followed).length;
}
