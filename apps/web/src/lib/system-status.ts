import type { Status } from "./api.ts";
import { ago, money } from "./format.ts";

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

/** When the worker last checked in and last moved a transfer, in words. */
export function workerDetail({ checkedInSecondsAgo, lastStepAt }: Status["worker"], checkedAt: number): string {
  const seen = checkedInSecondsAgo === null || checkedInSecondsAgo === undefined ? "Hasn't checked in" : `Checked in ${ago(new Date(checkedAt - checkedInSecondsAgo * 1000).toISOString(), checkedAt)}`;
  return lastStepAt ? `${seen}. The last step on any transfer was ${ago(lastStepAt, checkedAt)}` : `${seen}. No transfer has moved yet`;
}

/** What Veltrin's fee account holds and paid in the last day, in words. */
export function feeDetail({ balanceXlm, lastDay }: NonNullable<Status["feePayer"]>): string {
  const paid = `paid ${money(lastDay.feesXlm, 4)} XLM for ${lastDay.transactions} ${lastDay.transactions === 1 ? "transaction" : "transactions"} in the last day`;
  return balanceXlm === null ? `Veltrin's fee account ${paid}. Its balance couldn't be read` : `Veltrin's fee account holds ${money(balanceXlm)} XLM and ${paid}`;
}
