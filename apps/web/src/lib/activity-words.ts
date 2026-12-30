import { directionOf, type ActivityItem, type TransferActivity } from "./api.ts";
import { fromUnits, money } from "./format.ts";

export const OUTSIDE = "made outside the app";

/** The activity page's filter for refused calls, as its URL names it: `/app/activity?show=refused`. */
export const REFUSED_FILTER = "refused";

export type Filter = "all" | "out" | "in" | typeof REFUSED_FILTER;

/** Whether the activity page shows `item` under `filter`. */
export const matches = (item: ActivityItem, filter: Filter): boolean =>
  filter === "all" || (filter === REFUSED_FILTER ? item.kind === "refusal" : directionOf(item) === filter);

/** The line under a payment: where it came from, or what the rule did with it. */
export function note(item: TransferActivity): string {
  if (item.direction === "out") return item.madeOutsideApp ? OUTSIDE : item.funds === "not_sent" ? "Nothing left the vault" : "From your vault on Stellar";
  if (item.allocation) {
    const repaid = `${money(fromUnits(item.allocation.repaid, 7))} repaid by your rule`;
    return item.paymentsInAllocation > 1 ? `${repaid}, across ${item.paymentsInAllocation} payments` : repaid;
  }
  return item.invoice ? item.invoice.title : item.chain ? `From ${item.chain.name}` : "Income";
}
