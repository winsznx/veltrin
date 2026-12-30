import type { Plan, PriceCheck } from "../../lib/api.ts";
import { money, owed, saleTerms } from "../../lib/format.ts";
import { trimZeros } from "./pay-draft.ts";

const SEVEN = 10n ** 7n;
export function units(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * SEVEN + BigInt(fraction.padEnd(7, "0").slice(0, 7) || "0");
}
export const decimal = (value: bigint): string => `${value / SEVEN}.${(value % SEVEN).toString().padStart(7, "0")}`;
export const floorAt = (value: bigint, zero = 0n): bigint => (value < zero ? zero : value);

export function maxGap(prices: PriceCheck): number {
  return prices.assets.flatMap(({ feeds }) => feeds.map(({ gapBps }) => Math.abs(gapBps ?? 0))).reduce((max, gap) => Math.max(max, gap), 0);
}

const sevenDecimals = (value: string): string => money(trimZeros(value));

export function planDetail(plan: Plan): string {
  if (!plan.feasible) {
    const reason = plan.reasons[0] ?? "it can't be used now";
    return reason.charAt(0).toUpperCase() + reason.slice(1);
  }
  const held = plan.sold ? `, keeps ${sevenDecimals(plan.collateralAfter)} ${plan.sold.symbol}` : "";
  if (plan.kind === "cash") return `${money(plan.cashUsed)} from cash, no new debt`;
  if (plan.kind === "credit") return `Keeps your ${money(plan.cashAfter)} cash and everything you hold, adds ${owed(plan.borrowed)} of debt`;
  if (plan.kind === "sell" && plan.sold) return `Sells ${sevenDecimals(plan.sold.amount)} ${plan.sold.symbol} for about ${money(plan.sold.expected)}, ${saleTerms(plan.saleCost, "fees and price impact")}${held}`;
  if (plan.kind === "sell_and_credit" && plan.sold)
    return `Sells ${sevenDecimals(plan.sold.amount)} ${plan.sold.symbol} and borrows ${owed(plan.borrowed)}, ${saleTerms(plan.saleCost, "sale fees")}, plus interest on the loan${held}`;
  return `${money(plan.cashUsed)} from cash, ${owed(plan.borrowed)} from credit`;
}
