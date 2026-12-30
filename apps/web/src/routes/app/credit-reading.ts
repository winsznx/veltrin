import type { Position } from "../../lib/api.ts";
import { isPositive } from "../../lib/format.ts";

/** How old a price is, in words. */
export function minutes(seconds: number | null): string {
  if (seconds === null) return "no reading";
  if (seconds < 90) return `${seconds} s old`;
  return `${Math.round(seconds / 60)} min old`;
}

/** Health once `withdraw` XLM has left the collateral, or null when there is none to measure. */
export function healthAfterWithdraw(position: Position, withdraw: string): number | null {
  const xlm = position.collateral.find(({ symbol }) => symbol === "XLM");
  if (!xlm || position.health === null || !isPositive(xlm.amount)) return null;
  return Number(position.health) * (1 - Number(withdraw) / Number(xlm.amount));
}
