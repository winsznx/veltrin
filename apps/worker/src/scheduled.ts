/**
 * Scheduled payouts for vaults smart accounts own: once a schedule's run is open and the vault policy's
 * period has passed, the worker pays it through the API like any payment, from a quote of the vault's
 * cash, and signs the account's auth with the scheduler key under the schedule's rule. The API's fee
 * relay sends it. The policy holds the recipient, the chain, the amount and the fee to the rule, and
 * refuses a second payment in a period, so a worker that crashes and runs again can't pay twice.
 */
import { nextDue, type PolicySchedule } from "@veltrin/chains/policy";
import { openRun } from "@veltrin/domain/schedule";
import type { Database } from "@veltrin/store/database";
import { cancelSchedule, liveRuleSchedules, type Schedule } from "@veltrin/store/schedules";
import type { Log } from "./worker.ts";

export interface ScheduledPorts {
  /** The scheduler's Ed25519 public key in hex, as a rule's schedule names it. */
  scheduler: string;
  schedule(wallet: string, ruleId: number): Promise<PolicySchedule | null>;
  /**
   * Quotes the schedule's open run from cash, prepares it, signs the account's auth under `ruleId` and
   * submits it. Null when the API has no run to pay: none is open, it's already paid, or the limit is reached.
   */
  pay(schedule: string, ruleId: number): Promise<{ quote: string; dueOn: string; transfer: string; sent: string } | null>;
}

export type ScheduledStep =
  | { kind: "removed" }
  | { kind: "mismatch"; problem: string }
  | { kind: "waiting" }
  | { kind: "nothing to pay" }
  | { kind: "paid"; quote: string; dueOn: string; transfer: string; sent: string };

function mismatch(schedule: Schedule, onChain: PolicySchedule, scheduler: string): string | null {
  if (onChain.kind !== "pay_out") return "the account's rule isn't a payout";
  if (onChain.vault !== schedule.vault) return `the account's rule pays out of ${onChain.vault}`;
  if (onChain.scheduler.publicKey !== scheduler) return "the account's rule names another scheduler key";
  return null;
}

/** Takes one schedule one step: cancels it if the account removed its rule, otherwise pays its open run once the policy allows it. */
export async function payScheduled(sql: Database, ports: ScheduledPorts, schedule: Schedule, now: Date): Promise<ScheduledStep> {
  const rule = schedule.rule!;
  const onChain = await ports.schedule(rule.wallet, rule.ruleId!);
  if (onChain === null) {
    await cancelSchedule(sql, schedule.id);
    return { kind: "removed" };
  }
  const problem = mismatch(schedule, onChain, ports.scheduler);
  if (problem) return { kind: "mismatch", problem };
  if (openRun(schedule, now) === null || nextDue(onChain) > now.getTime() / 1000) return { kind: "waiting" };
  const paid = await ports.pay(schedule.id, rule.ruleId!);
  return paid ? { kind: "paid", ...paid } : { kind: "nothing to pay" };
}

/** Takes every live schedule under a rule one step. One schedule failing doesn't hold up the rest. */
export async function payScheduledOnce(sql: Database, ports: ScheduledPorts, log: Log, now = new Date()): Promise<void> {
  for (const schedule of await liveRuleSchedules(sql)) {
    try {
      const step = await payScheduled(sql, ports, schedule, now);
      if (step.kind === "removed") log("schedule rule removed", { schedule: schedule.id, vault: schedule.vault });
      if (step.kind === "mismatch") log("schedule skipped", { schedule: schedule.id, vault: schedule.vault, problem: step.problem });
      if (step.kind === "paid") log("scheduled payout sent", { schedule: schedule.id, vault: schedule.vault, dueOn: step.dueOn, quote: step.quote, transfer: step.transfer, sent: step.sent });
    } catch (error) {
      log("scheduled payout failed", { schedule: schedule.id, vault: schedule.vault, problem: error instanceof Error ? error.message.split("\n")[0] : String(error) });
    }
  }
}
