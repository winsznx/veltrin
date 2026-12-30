import type { Position, Rule } from "../../lib/api.ts";
import { fromUnits, money } from "../../lib/format.ts";

export const BASIS_POINTS = 10_000;
const DECIMALS = 7;
const SCALE = 10n ** BigInt(DECIMALS);

export interface Draft {
  repay: string;
  reserve: string;
  maxRepay: string;
}

interface Checked {
  repayBps: number | null;
  reserveBps: number | null;
  maxRepay: string | null;
  errors: Partial<Record<keyof Draft | "total", string>>;
}

export const NO_RULE: Rule = { repayBps: 0, reserveBps: 0, maxRepay: "0" };

export function percentText(bps: number): string {
  const whole = Math.floor(bps / 100);
  const rest = bps % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0").replace(/0$/, "")}`;
}

export function draftOf(rule: Rule): Draft {
  return { repay: percentText(rule.repayBps), reserve: percentText(rule.reserveBps), maxRepay: trimDecimal(rule.maxRepay) };
}

function trimDecimal(value: string): string {
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

function readPercent(text: string): number | string {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return "Enter a percentage, like 50 or 12.5.";
  const bps = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bps > BASIS_POINTS ? "That's more than 100%." : bps;
}

function readMaxRepay(text: string): string {
  const value = text.trim();
  if (!/^\d+(\.\d+)?$/.test(value)) return "Enter an amount in USDC, like 50.";
  if ((value.split(".")[1] ?? "").length > DECIMALS) return "USDC on Stellar has 7 decimal places at most.";
  return "";
}

export function check(draft: Draft): Checked {
  const errors: Checked["errors"] = {};
  const repay = readPercent(draft.repay);
  const reserve = readPercent(draft.reserve);
  if (typeof repay === "string") errors.repay = repay;
  if (typeof reserve === "string") errors.reserve = reserve;
  const maxRepayError = readMaxRepay(draft.maxRepay);
  if (maxRepayError) errors.maxRepay = maxRepayError;
  const repayBps = typeof repay === "number" ? repay : null;
  const reserveBps = typeof reserve === "number" ? reserve : null;
  if (repayBps !== null && reserveBps !== null && repayBps + reserveBps > BASIS_POINTS) {
    errors.total = `Repay and reserve add up to ${percentText(repayBps + reserveBps)}%. Together they can be 100% at most.`;
  }
  return { repayBps, reserveBps, maxRepay: maxRepayError ? null : trimDecimal(draft.maxRepay.trim()), errors };
}

export function toUnits(value: string): bigint {
  const [whole = "0", fraction = ""] = value.replace(/^-/, "").split(".");
  const units = BigInt(whole || "0") * SCALE + BigInt(fraction.padEnd(DECIMALS, "0").slice(0, DECIMALS) || "0");
  return value.startsWith("-") ? -units : units;
}

export function usdc(units: bigint): string {
  return money(fromUnits(units.toString(), DECIMALS));
}

export function headline(position: Position): { title: string; lede: string } {
  if (!position.rule) {
    return { title: "No rule yet. Set how each payment you get is split.", lede: "Until there's a rule, income waits at its invoice address and nothing is split." };
  }
  if (position.paused) {
    return { title: "Your rule is paused. Income waits until you resume it.", lede: "Payments still arrive. They stay at their invoice address and are split by the rule once you resume." };
  }
  const { repayBps, reserveBps } = position.rule;
  return {
    title: `${percentText(repayBps)}% repays debt, ${percentText(reserveBps)}% goes to reserve, ${percentText(BASIS_POINTS - repayBps - reserveBps)}% comes to you.`,
    lede: "The rule lives in the vault contract. Every payment that lands is split by it, and nobody but you can change it.",
  };
}
