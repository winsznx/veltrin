import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import type { State } from "@veltrin/domain/transfer";
import { SETTLED } from "@veltrin/domain/transfer";
import type { Database } from "@veltrin/store/database";
import { find, type Transfer } from "@veltrin/store/transfers";
import { assert, sleep } from "@veltrin/chains/util";

const MAIN = fileURLToPath(new URL("../../../apps/worker/src/main.ts", import.meta.url));
const WATCH_MS = 25;

/** Runs the real worker as its own process, so that killing it is a real crash. It never outlives this one. */
export function startWorker(databaseUrl: string) {
  const child = spawn(process.execPath, [MAIN], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const orphan = () => child.kill("SIGKILL");
  process.once("exit", orphan);
  child.once("exit", () => process.off("exit", orphan));
  const end = async (signal: "SIGKILL" | "SIGTERM") => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill(signal);
    await exited;
  };
  return { crash: () => end("SIGKILL"), stop: () => end("SIGTERM") };
}

/** Waits until the transfer is in one of `states`, or fails if it settles somewhere else. */
export async function waitForState(sql: Database, id: string, states: State[], timeoutMs: number): Promise<Transfer> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const transfer = await find(sql, id);
    assert(transfer !== undefined, `transfer ${id} disappeared`);
    if (states.includes(transfer.state)) return transfer;
    assert(!SETTLED.includes(transfer.state), `transfer ${id} ended as ${transfer.state}: ${transfer.problem}`);
    await sleep(WATCH_MS);
  }
  throw new Error(`transfer ${id} did not reach ${states.join(" or ")} within ${timeoutMs} ms`);
}
