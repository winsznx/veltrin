import type { Status } from "./api.ts";

/** The worker checks in every 15 seconds, so this long without one means it stopped, not that it's quiet. */
const WORKER_LATE_SECONDS = 60;

export type WorkerState = "running" | "stopped" | "unknown";

/** Whether the settlement worker runs, from its own check-ins. A worker too old to send any reads as unknown, never as down. */
export function workerState({ checkedInSecondsAgo }: Pick<Status["worker"], "checkedInSecondsAgo">): WorkerState {
  if (checkedInSecondsAgo === null || checkedInSecondsAgo === undefined) return "unknown";
  return checkedInSecondsAgo <= WORKER_LATE_SECONDS ? "running" : "stopped";
}

/** The status page's one-line verdict, and a shorter one for the footer. It claims everything works only when every part, the worker included, says so. */
export function verdict(status: Pick<Status, "ready" | "database" | "stellar" | "worker">): { ok: boolean; text: string; short: string } {
  if (!status.ready || !status.database.healthy || !status.stellar.healthy) return { ok: false, text: "Something is down.", short: "Something is down" };
  const worker = workerState(status.worker);
  if (worker === "running") return { ok: true, text: "Everything is working.", short: "All systems answering" };
  if (worker === "stopped") return { ok: false, text: "The settlement worker has stopped, so payments wait to be delivered and split.", short: "The worker has stopped" };
  return { ok: false, text: "The API is working. The settlement worker hasn't said it's running.", short: "API working, worker unknown" };
}
