import type { Invoice, Position, Schedule } from "../../lib/api.ts";
import { repaysDebt } from "../../lib/split.ts";
import { openRunLine } from "../../lib/schedule-words.ts";
import { compare, day, fromUnits, money, short, toUnits } from "../../lib/format.ts";

const BASIS_POINTS = 10_000;
const PLACES = 7;
const WAITING: ReadonlySet<Invoice["status"]> = new Set(["open", "paying", "partly_paid"]);

export interface NextLine {
  key: "moving" | "scheduled" | "invoices" | "income";
  text: string;
}

const percent = (bps: number): string => `${bps / 100}%`;
const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

function moving({ inTransit }: Pick<Position, "inTransit">): NextLine | null {
  if (inTransit.count === 0) return null;
  const sides = [
    compare(inTransit.out, "0") > 0 ? `${money(inTransit.out)} USDC out` : null,
    compare(inTransit.in, "0") > 0 ? `${money(inTransit.in)} USDC in` : null,
  ].filter((side): side is string => side !== null);
  const what = `${inTransit.count} ${plural(inTransit.count, "payment is", "payments are")} moving now`;
  return { key: "moving", text: sides.length > 0 ? `${what}: ${sides.join(" and ")}.` : `${what}.` };
}

/** Due dates are calendar days, so they read the same everywhere. */
function scheduled(schedules: readonly Schedule[]): NextLine | null {
  const due = schedules
    .flatMap((schedule) => {
      const on = schedule.open ?? schedule.upcoming[0];
      return on ? [{ schedule, on, now: schedule.open !== null }] : [];
    })
    .sort((a, b) => a.on.localeCompare(b.on))[0];
  if (!due) return null;
  const { schedule, on, now } = due;
  const what = `${money(schedule.amount)} USDC to ${short(schedule.recipient)}`;
  return { key: "scheduled", text: now ? `Scheduled: ${what} is due now. ${openRunLine(schedule.signedBy)}` : `Scheduled: ${what} on ${day(on)}.` };
}

function invoices(list: readonly Invoice[]): NextLine | null {
  const waiting = list.filter(({ status }) => WAITING.has(status));
  if (waiting.length === 0) return null;
  const total = waiting.reduce((sum, { amount }) => sum + toUnits(amount, PLACES), 0n);
  return { key: "invoices", text: `${waiting.length} ${plural(waiting.length, "invoice waits", "invoices wait")} to be paid, ${money(fromUnits(total.toString(), PLACES))} USDC in all.` };
}

function income({ rule, paused }: Pick<Position, "rule" | "paused">): NextLine {
  if (!rule) return { key: "income", text: "No rule yet. Income waits at its invoice address until you set how it splits." };
  if (paused) return { key: "income", text: "Your rule is paused. Income waits at its invoice address until you resume it." };
  const capped = rule.repayBps > 0 && !repaysDebt(rule);
  if (capped) return { key: "income", text: `Your rule's repay cap is 0, so each payment in repays nothing: ${percent(rule.reserveBps)} goes to reserve and ${percent(BASIS_POINTS - rule.reserveBps)} comes to you.` };
  const rest = BASIS_POINTS - rule.repayBps - rule.reserveBps;
  return { key: "income", text: `Each payment in splits by your rule: ${percent(rule.repayBps)} repays debt, ${percent(rule.reserveBps)} goes to reserve, ${percent(rest)} comes to you.` };
}

/** What happens next for the vault, from what's moving now to how the next payment in will split. */
export function upNext(
  position: Pick<Position, "inTransit" | "rule" | "paused">,
  schedules: readonly Schedule[],
  invoiceList: readonly Invoice[],
): NextLine[] {
  return [moving(position), scheduled(schedules), invoices(invoiceList), income(position)].filter((line): line is NextLine => line !== null);
}
