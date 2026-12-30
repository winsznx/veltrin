/**
 * The owner's daily cap for automatic repayment, checked before the API sees it, and how a policy
 * period reads on /app/rules.
 */

import type { AccountRule } from "./api.ts";

const CAP_PATTERN = /^\d+(\.\d{1,7})?$/;
const MAX_CAP = 1_000_000;
const DAY_SECONDS = 86_400;
const HOUR_SECONDS = 3600;

/** Why `text` can't be a daily cap in USDC, or null when it can. */
export function capProblem(text: string): string | null {
  const value = text.trim();
  if (value === "") return "Enter the most Veltrin may repay in a day.";
  if (!CAP_PATTERN.test(value)) return "Use a number with at most 7 decimals, like 25 or 12.5.";
  const cap = Number(value);
  if (cap <= 0) return "The cap must be above zero.";
  if (cap > MAX_CAP) return "The cap can be at most 1,000,000 USDC.";
  return null;
}

/** A policy period in words: "a day", "an hour", "every 6 hours". */
export function per(seconds: number): string {
  if (seconds === DAY_SECONDS) return "a day";
  if (seconds === HOUR_SECONDS) return "an hour";
  return seconds % HOUR_SECONDS === 0 ? `every ${seconds / HOUR_SECONDS} hours` : `every ${seconds} seconds`;
}

/** The account's rules that let a scheduler key repay `vault`'s debt now, as the chain holds them. Two rules mean two caps a day. */
export function repayRulesOnChain(rules: readonly AccountRule[], vault: string): AccountRule[] {
  return rules.filter(({ limits }) => limits?.kind === "repay" && limits.vault === vault);
}
