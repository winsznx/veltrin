/**
 * Automatic repayment: for each live rule, once the vault policy's period has passed, repays as much
 * of the vault's debt as its cash and the rule's cap allow. The scheduler key signs the smart account's
 * auth under that rule alone, and the API's fee relay pays the fee, so the key holds nothing. The chain
 * is the only guard that matters: the policy refuses a second repayment in a period or one over the cap,
 * so a worker that crashes and runs again can't repay twice.
 */
import { nextDue, type PolicySchedule } from "@veltrin/chains/policy";
import type { Database } from "@veltrin/store/database";
import {
  forgetRepayment,
  liveRepayRules,
  markRepayRuleRemoved,
  nameRepayment,
  saveRepayment,
  settleRepayment,
  unsettledRepayments,
  type Repayment,
  type RepayRule,
} from "@veltrin/store/repay-rules";
import { transactionFor } from "@veltrin/store/sponsored";
import type { Log } from "./worker.ts";

/** How often the worker looks at the rules. A repayment is due once a day, so a minute late is nothing. */
export const REPAY_MS = 60_000;
/** Seconds past due before trying, so a ledger clock a little behind this one doesn't refuse it. */
const DUE_MARGIN_SECONDS = 30;
/** The scheduler's signature lasts about five minutes, and a relayed transaction one. Not found well after that, it never landed. */
const LOST_AFTER_MS = 10 * 60_000;

export interface RepayPorts {
  /** The scheduler's Ed25519 public key in hex, as a rule's schedule names it. */
  scheduler: string;
  schedule(wallet: string, ruleId: number): Promise<PolicySchedule | null>;
  /** The vault's USDC cash and its USDC debt to the pool, in Stellar units. */
  owed(vault: string): Promise<{ cash: bigint; debt: bigint }>;
  /** The vault's `repay(amount)`, signed by the scheduler under `ruleId` and not yet sent, so it can be saved first. */
  prepare(wallet: string, vault: string, ruleId: number, amount: bigint): Promise<PreparedRepayment>;
  /** What became of a sent repayment, or null while the network hasn't decided. */
  outcome(hash: string, sentAt: Date, now: Date): Promise<{ status: "landed" | "failed"; ledger: number | null } | null>;
}

export interface PreparedRepayment {
  /** The digest the fee relay books this request under. */
  request: string;
  /** Sends it through the fee relay. `ledger` is null while it's still pending. An error doesn't mean it wasn't sent. */
  send(): Promise<{ hash: string; ledger: number | null }>;
}

/** Why a live rule wasn't repaid this time, or what was sent. */
export type RepayStep =
  | { kind: "removed" }
  | { kind: "mismatch"; problem: string }
  | { kind: "waiting"; until: number }
  | { kind: "nothing owed" }
  | { kind: "sent"; hash: string; amount: bigint; landed: boolean };

function mismatch(rule: RepayRule, schedule: PolicySchedule, scheduler: string): string | null {
  if (schedule.kind !== "repay") return "the account's rule isn't a repayment";
  if (schedule.vault !== rule.vault) return `the account's rule repays ${schedule.vault}`;
  if (schedule.scheduler.publicKey !== scheduler) return "the account's rule names another scheduler key";
  return null;
}

/** Takes one live rule one step: drops it if the account removed it, otherwise repays it if it's due. */
export async function repayRule(sql: Database, ports: RepayPorts, rule: RepayRule, pending: ReadonlySet<string>, now: Date): Promise<RepayStep> {
  const schedule = await ports.schedule(rule.wallet, rule.ruleId!);
  if (schedule === null) {
    await markRepayRuleRemoved(sql, rule.id);
    return { kind: "removed" };
  }
  const problem = mismatch(rule, schedule, ports.scheduler);
  if (problem) return { kind: "mismatch", problem };
  const due = nextDue(schedule) + DUE_MARGIN_SECONDS;
  if (due > now.getTime() / 1000 || pending.has(rule.id)) return { kind: "waiting", until: due };
  const { cash, debt } = await ports.owed(rule.vault);
  const amount = [cash, debt, schedule.maxAmount].reduce((least, next) => (next < least ? next : least));
  if (amount <= 0n) return { kind: "nothing owed" };
  const prepared = await ports.prepare(rule.wallet, rule.vault, rule.ruleId!, amount);
  const id = await saveRepayment(sql, { request: prepared.request, rule: rule.id, amount }, now);
  const sent = await prepared.send();
  await nameRepayment(sql, id, sent.hash);
  if (sent.ledger !== null) await settleRepayment(sql, id, "landed", sent.ledger);
  return { kind: "sent", hash: sent.hash, amount, landed: sent.ledger !== null };
}

/** The hash an unsettled repayment was sent under. One whose answer never came is found by the relay's booking. */
async function hashOf(sql: Database, repayment: Repayment): Promise<string | null> {
  if (repayment.tx !== null || repayment.request === null) return repayment.tx;
  const booked = await transactionFor(sql, repayment.request);
  if (booked !== null) await nameRepayment(sql, repayment.id, booked);
  return booked;
}

/** Settles what earlier rounds sent and left pending, then takes every live rule one step. One rule failing doesn't hold up the rest. */
export async function repayOnce(sql: Database, ports: RepayPorts, log: Log, now = new Date()): Promise<void> {
  const pending = new Set<string>();
  for (const repayment of await unsettledRepayments(sql)) {
    const tx = await hashOf(sql, repayment);
    if (tx === null && lostAfter(repayment.sentAt, now)) {
      await forgetRepayment(sql, repayment.id);
      continue;
    }
    const outcome = tx === null ? null : await ports.outcome(tx, repayment.sentAt, now);
    if (outcome === null) {
      pending.add(repayment.rule);
      continue;
    }
    await settleRepayment(sql, repayment.id, outcome.status, outcome.ledger);
    log("repayment settled", { tx, status: outcome.status, ledger: outcome.ledger });
  }
  for (const rule of await liveRepayRules(sql)) {
    try {
      const step = await repayRule(sql, ports, rule, pending, now);
      if (step.kind === "removed") log("repay rule removed", { rule: rule.id, vault: rule.vault });
      if (step.kind === "mismatch") log("repay rule skipped", { rule: rule.id, vault: rule.vault, problem: step.problem });
      if (step.kind === "sent") log("repaid", { rule: rule.id, vault: rule.vault, tx: step.hash, amount: String(step.amount), landed: step.landed });
    } catch (error) {
      log("repayment failed", { rule: rule.id, vault: rule.vault, problem: error instanceof Error ? error.message.split("\n")[0] : String(error) });
    }
  }
}

export const lostAfter = (sentAt: Date, now: Date): boolean => now.getTime() - sentAt.getTime() > LOST_AFTER_MS;
