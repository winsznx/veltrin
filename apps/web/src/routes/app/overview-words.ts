import type { Position } from "../../lib/api.ts";
import { amount, isPositive, money } from "../../lib/format.ts";

export function headline(position: Position): string {
  const held = position.collateral.filter(({ amount: units }) => isPositive(units));
  if (held.length === 0) {
    return isPositive(position.cash)
      ? `You have ${money(position.cash)} USDC to pay with. Add XLM to pay from credit too.`
      : "Your vault is ready. Add XLM to start paying from credit.";
  }
  const keep = held.map(({ amount: units, symbol }) => `${amount(units)} ${symbol}`).join(" and ");
  return `You can pay up to ${money(position.payUpTo)} USDC today, Circle's fee included, and keep all ${keep}.`;
}

export function lede(position: Position): string {
  const spend = "Payments go from cash first, then from credit against what you hold.";
  if (!position.rule) return `${spend} Set a rule to split the income that comes back.`;
  return `${spend} Income that comes back splits by your rule.`;
}
