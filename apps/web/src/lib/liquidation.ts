import type { Position } from "./api.ts";
import { compare, isPositive, money } from "./format.ts";
import { fallToFloor } from "./health.ts";

/** Below this the pool lets anyone start a liquidation. */
const POOL_LIMIT = "1";

export interface LiquidationWarning {
  title: string;
  body: string;
}

/**
 * What to tell the owner about liquidation, or null while health is at or above their floor. It comes
 * before one can start, because the pool refuses a repayment or more collateral once one has.
 */
export function liquidationWarning({ health, minHealth, debt, liquidating }: Pick<Position, "health" | "minHealth" | "debt" | "liquidating">): LiquidationWarning | null {
  if (liquidating) {
    return {
      title: "A liquidation is running on this vault.",
      body: "Until it ends, the Blend pool refuses to let the vault repay, add XLM, withdraw XLM or borrow, and income that would repay debt waits at its invoice address. You can still withdraw cash, pay from cash and move your reserve to cash. If nobody has filled it after 500 ledgers, about 40 minutes, anyone can ask the pool to remove it, and then the vault can repay again.",
    };
  }
  if (health === null || !isPositive(debt) || compare(health, minHealth) >= 0) return null;
  const act = "Repay from cash or add XLM now, because once a liquidation starts the vault can't do either.";
  if (compare(health, POOL_LIMIT) < 0) return { title: "This vault can be liquidated now.", body: `Health is ${money(health)}, under the pool's limit of 1.00, so anyone can start a liquidation. ${act}` };
  const fall = fallToFloor(health, POOL_LIMIT) ?? 0;
  return { title: "This vault is getting close to liquidation.", body: `Health is ${money(health)}. If XLM falls another ${fall.toFixed(1)}%, health reaches 1.00, and below that anyone can start a liquidation. ${act}` };
}

/** Why the forms that go through the pool can't be used, or null when no liquidation is running. */
export const refusedByLiquidation = ({ liquidating }: Pick<Position, "liquidating">): string | null =>
  liquidating ? "A liquidation is running on this vault, so the pool refuses this until it ends." : null;
