import { day, money, owed } from "../lib/format.ts";
import type { Position, RepayRule } from "../lib/api.ts";

const PLACES = 7;
const SCALE = 10n ** BigInt(PLACES);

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

function units(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) throw new Error(`not a decimal: ${value}`);
  const [, sign, whole, fraction = ""] = match;
  const magnitude = BigInt(whole!) * SCALE + BigInt(fraction.padEnd(PLACES, "0").slice(0, PLACES));
  return sign ? -magnitude : magnitude;
}

function decimal(value: bigint): string {
  const text = value.toString().padStart(PLACES + 1, "0");
  return `${text.slice(0, -PLACES)}.${text.slice(-PLACES)}`;
}

function nextAutomatic(rule: AutomaticRepayment, now: number, timeZone: string): string {
  const last = rule.repayments.find(({ status }) => status !== "failed");
  const due = last ? Date.parse(last.sentAt) + rule.periodSeconds * 1000 : now;
  const when = due <= now ? "today" : `on ${day(new Date(due).toISOString(), timeZone)}`;
  return `Repays up to ${money(rule.cap)} USDC from cash ${when}, on its own.`;
}

/** The credit line the rail shows: what's borrowed against what could be, and what repays it next. */
export function creditLine(
  position: Pick<Position, "debt" | "credit" | "rule" | "paused">,
  automatic: AutomaticRepayment | null,
  now: number,
  timeZone: string,
): CreditLine {
  const debt = units(position.debt);
  const limit = debt + units(position.credit);
  const used = limit > 0n ? Number((debt * 10_000n) / limit) / 10_000 : 0;
  const line = { borrowed: owed(decimal(debt)), limit: money(decimal(limit)), used };
  if (debt <= 0n) return { ...line, next: "Nothing borrowed. Credit is there when a payment needs it." };
  if (automatic?.status === "live") return { ...line, next: nextAutomatic(automatic, now, timeZone) };
  if (!position.rule || position.rule.repayBps === 0) return { ...line, next: "No rule repays it yet. Set one in Rules." };
  if (position.paused) return { ...line, next: "Your rule is paused, so income repays nothing for now." };
  const share = `${position.rule.repayBps / 100}%`;
  const cap = units(position.rule.maxRepay) > 0n ? `, up to ${money(position.rule.maxRepay)} USDC` : "";
  return { ...line, next: `The next payment in repays ${share} of it${cap}.` };
}
