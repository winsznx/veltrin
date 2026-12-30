import { day, fromUnits, money, owed, toUnits } from "../lib/format.ts";
import type { Position, RepayRule } from "../lib/api.ts";
import { repaysDebt } from "../lib/split.ts";

const PLACES = 7;

export type AutomaticRepayment = Pick<RepayRule, "cap" | "periodSeconds" | "status"> & {
  repayments: Pick<RepayRule["repayments"][number], "sentAt" | "status">[];
};

export interface CreditLine {
  /** What the vault owes the pool, rounded up. */
  borrowed: string;
  /** What it owes plus what it can still borrow, cut down. */
  limit: string;
  /** How much of the limit is used, from 0 to 1. */
  used: number;
  /** When and how the debt is next repaid. */
  next: string;
}

function nextAutomatic(rule: AutomaticRepayment, now: number, timeZone: string): string {
  const last = rule.repayments.find(({ status }) => status !== "failed");
  const due = last ? Date.parse(last.sentAt) + rule.periodSeconds * 1000 : now;
  const when = due <= now ? "today" : `on ${day(new Date(due).toISOString(), timeZone)}`;
  return `Repays up to ${money(rule.cap)} USDC from cash ${when}, on its own.`;
}

/** The credit line the rail shows: what's borrowed against what could be, and what repays it next. */
export function creditLine(
  position: Pick<Position, "debt" | "credit" | "creditBlockers" | "rule" | "paused">,
  automatic: AutomaticRepayment | null,
  now: number,
  timeZone: string,
): CreditLine {
  const debt = toUnits(position.debt, PLACES);
  const limit = debt + toUnits(position.credit, PLACES);
  const used = limit > 0n ? Number((debt * 10_000n) / limit) / 10_000 : 0;
  const line = { borrowed: owed(fromUnits(debt.toString(), PLACES)), limit: money(fromUnits(limit.toString(), PLACES)), used };
  if (debt <= 0n) return { ...line, next: position.creditBlockers.length > 0 ? "Nothing borrowed. New credit is paused for now." : "Nothing borrowed. Credit is there when a payment needs it." };
  if (automatic?.status === "live") return { ...line, next: nextAutomatic(automatic, now, timeZone) };
  if (!position.rule || position.rule.repayBps === 0) return { ...line, next: "No rule repays it yet. Set one in Rules." };
  if (position.paused) return { ...line, next: "Your rule is paused, so income repays nothing for now." };
  if (!repaysDebt(position.rule)) return { ...line, next: "Your rule's repay cap is 0, so income repays nothing. Raise it in Rules." };
  const share = `${position.rule.repayBps / 100}%`;
  return { ...line, next: `The next payment in repays ${share} of it, up to ${money(position.rule.maxRepay)} USDC.` };
}
