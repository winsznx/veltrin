import { isPositive, money } from "./format.ts";

/** Health in words. A vault with debt has no figure only while the pool's oracle has no price for its collateral. */
export function healthText({ health, debt }: { health: string | null; debt: string }, noDebt: string): string {
  if (health !== null) return money(health);
  return isPositive(debt) ? "Unknown, no XLM price" : noDebt;
}

/**
 * With debt fixed, health moves in step with the collateral's price, so the fall that brings health
 * to the floor is 1 - floor / health.
 */
export function fallToFloor(health: string | null, minHealth: string): number | null {
  if (health === null) return null;
  const now = Number(health);
  const floor = Number(minHealth);
  if (!(now > 0) || !(floor > 0)) return null;
  return Math.max(0, (1 - floor / now) * 100);
}
