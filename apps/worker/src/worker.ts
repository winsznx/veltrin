import { setTimeout as delay } from "node:timers/promises";
import { RateLimited } from "@veltrin/chains/iris";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { beat } from "@veltrin/store/heartbeat";
import type { InvoiceCursor } from "@veltrin/store/invoices";
import { LeaseLostError, advance, claim, postpone, renew, type Claim } from "@veltrin/store/transfers";
import { DISCOVER_MS, discoverOnce, type BurnSource } from "./discover.ts";
import { followOnce, type Following } from "./follow.ts";
import { REPAY_MS, repayOnce, type RepayPorts } from "./repay.ts";
import { payScheduledOnce, type ScheduledPorts } from "./scheduled.ts";
import { KEEP_ALIVE_MS, keepAliveOnce, type Rent } from "./keep-alive.ts";
import type { Ports } from "./ports.ts";
import { step } from "./step.ts";
import { SWEEP_MS, sweepOnce } from "./sweep.ts";

/** Renewed while a step runs, so it only lapses when the worker has died. */
const LEASE_MS = 15_000;
const RENEW_MS = LEASE_MS / 3;
const IDLE_MS = 500;
const SETTLE_MS = 2_000;
const FIRST_RETRY_MS = 2_000;
const LONGEST_RETRY_MS = 5 * 60_000;
const LANES = 4;
/** About two ledgers, so a payout made outside the app shows within seconds of landing. */
const FOLLOW_MS = 10_000;
/** The status page calls the worker down after a minute without one, so three can be missed. */
const BEAT_MS = 15_000;

export type Log = (event: string, detail: Record<string, unknown>) => void;

/** Doubles with every failure, spread out so that workers do not retry in step. */
export function retryDelay(failures: number, random = Math.random()): number {
  const ceiling = Math.min(FIRST_RETRY_MS * 2 ** failures, LONGEST_RETRY_MS);
  return Math.round(ceiling * (0.5 + random / 2));
}

/** Takes one due transfer one step further. Returns false when nothing was due. */
export async function workOnce(sql: Database, ports: Ports, log: Log): Promise<boolean> {
  const held = await claim(sql, LEASE_MS);
  if (!held) return false;
  const { id, state, failures } = held.transfer;
  const heartbeat = setInterval(() => {
    renew(sql, held, LEASE_MS).catch((error) => log("lease not renewed", { id, problem: String(error) }));
  }, RENEW_MS);
  try {
    await takeStep(sql, ports, held, log);
  } catch (error) {
    if (error instanceof LeaseLostError) {
      log("lease lost", { id, state });
      return true;
    }
    const problem = error instanceof Error ? error.message.split("\n")[0]! : String(error);
    const waitMs = error instanceof RateLimited ? error.retryAfterMs : retryDelay(failures);
    log("retry later", { id, state, problem, waitMs });
    await postpone(sql, held, waitMs, problem);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

async function takeStep(sql: Database, ports: Ports, held: Claim, log: Log): Promise<void> {
  const { id, state } = held.transfer;
  const outcome = await step(held.transfer, ports, Date.now());
  if ("waitMs" in outcome) {
    if (outcome.problem !== undefined && outcome.problem !== held.transfer.problem) log("waiting", { id, state, problem: outcome.problem });
    return postpone(sql, held, outcome.waitMs, outcome.problem);
  }

  const moved = await advance(sql, held, outcome.to, outcome.patch, outcome.detail);
  log("moved", { id, from: state, to: outcome.to, ...outcome.detail });
  // The move may have saved why it stopped, which releasing the lease must not wipe.
  if (!outcome.send) return postpone(sql, moved, 0, moved.transfer.problem);

  try {
    await outcome.send();
  } catch (error) {
    if (!(error instanceof SubmissionRejected)) throw error;
    const returned = await advance(sql, moved, state, {}, { retry: error.message });
    log("submission refused", { id, problem: error.message });
    return postpone(sql, returned, retryDelay(1));
  }
  await postpone(sql, moved, SETTLE_MS);
}

export interface RunOptions {
  /** How many transfers this worker moves at once. */
  lanes?: number;
  sweepMs?: number;
  /** Reads vaults' history from the chain. Left out, the worker only moves transfers. */
  following?: Following;
  /** The chains payers burn on, searched for payments nobody reported. Left out, only reported ones are followed. */
  discovering?: readonly BurnSource[];
  /** Pays the rent that keeps open invoices' addresses alive. Left out, nobody renews them. */
  renewing?: Rent;
  /** Repays smart accounts' vaults under their rules. Left out, with no scheduler key, nothing repays automatically. */
  repaying?: RepayPorts;
  /** Pays smart accounts' schedules under their rules. Left out, with no scheduler key, those schedules wait. */
  paying?: ScheduledPorts;
}

/**
 * Moves several transfers at once, so one slow mint can't hold up the rest. Each transfer still
 * takes one step at a time, because a lane only works on a transfer while it holds the lease.
 * The sweeper keeps its own clock beside them.
 */
export async function run(sql: Database, ports: Ports, log: Log, signal: AbortSignal, { lanes = LANES, sweepMs = SWEEP_MS, following, discovering, renewing, repaying, paying }: RunOptions = {}): Promise<void> {
  async function work(): Promise<void> {
    while (!signal.aborted) {
      let worked = false;
      try {
        worked = await workOnce(sql, ports, log);
      } catch (error) {
        log("database unavailable", { problem: String(error) });
      }
      if (!worked) await delay(IDLE_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  async function sweep(): Promise<void> {
    let from: InvoiceCursor | null = null;
    while (!signal.aborted) {
      try {
        from = (await sweepOnce(sql, ports.allocator, log, from)).next;
      } catch (error) {
        log("sweep failed", { problem: String(error) });
      }
      await delay(sweepMs, undefined, { signal }).catch(() => undefined);
    }
  }
  async function checkIn(): Promise<void> {
    while (!signal.aborted) {
      try {
        await beat(sql);
      } catch (error) {
        log("heartbeat failed", { problem: String(error) });
      }
      await delay(BEAT_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  async function follow(reading: Following): Promise<void> {
    const owners = new Map<string, string>();
    while (!signal.aborted) {
      try {
        await followOnce(sql, reading, owners, log);
      } catch (error) {
        log("follow failed", { problem: String(error) });
      }
      await delay(FOLLOW_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  async function discover(sources: readonly BurnSource[]): Promise<void> {
    while (!signal.aborted) {
      await discoverOnce(sql, sources, log);
      await delay(DISCOVER_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  async function keepAlive(rent: Rent): Promise<void> {
    let from: InvoiceCursor | null = null;
    while (!signal.aborted) {
      try {
        from = await keepAliveOnce(sql, rent, ports.allocator, log, from);
      } catch (error) {
        log("addresses not renewed", { problem: String(error) });
      }
      await delay(KEEP_ALIVE_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  async function repay(ports: RepayPorts): Promise<void> {
    while (!signal.aborted) {
      try {
        await repayOnce(sql, ports, log);
      } catch (error) {
        log("repay round failed", { problem: String(error) });
      }
      await delay(REPAY_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  async function pay(ports: ScheduledPorts): Promise<void> {
    while (!signal.aborted) {
      try {
        await payScheduledOnce(sql, ports, log);
      } catch (error) {
        log("scheduled round failed", { problem: String(error) });
      }
      await delay(REPAY_MS, undefined, { signal }).catch(() => undefined);
    }
  }
  await Promise.all([checkIn(), sweep(), ...(following ? [follow(following)] : []), ...(discovering ? [discover(discovering)] : []), ...(renewing ? [keepAlive(renewing)] : []), ...(repaying ? [repay(repaying)] : []), ...(paying ? [pay(paying)] : []), ...Array.from({ length: lanes }, work)]);
}
