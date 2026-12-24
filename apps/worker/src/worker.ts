import { setTimeout as delay } from "node:timers/promises";
import { RateLimited } from "@veltrin/chains/iris";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import type { InvoiceCursor } from "@veltrin/store/invoices";
import { LeaseLostError, advance, claim, postpone, renew, type Claim } from "@veltrin/store/transfers";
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
  if ("waitMs" in outcome) return postpone(sql, held, outcome.waitMs);

  const moved = await advance(sql, held, outcome.to, outcome.patch, outcome.detail);
  log("moved", { id, from: state, to: outcome.to, ...outcome.detail });
  if (!outcome.send) return postpone(sql, moved, 0);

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

export async function run(sql: Database, ports: Ports, log: Log, signal: AbortSignal): Promise<void> {
  let sweptAt = 0;
  let sweepFrom: InvoiceCursor | null = null;
  while (!signal.aborted) {
    if (Date.now() - sweptAt >= SWEEP_MS) {
      sweptAt = Date.now();
      try {
        sweepFrom = (await sweepOnce(sql, ports.allocator, log, sweepFrom)).next;
      } catch (error) {
        log("sweep failed", { problem: String(error) });
      }
    }
    let worked = false;
    try {
      worked = await workOnce(sql, ports, log);
    } catch (error) {
      log("database unavailable", { problem: String(error) });
    }
    if (!worked) await delay(IDLE_MS, undefined, { signal }).catch(() => undefined);
  }
}
