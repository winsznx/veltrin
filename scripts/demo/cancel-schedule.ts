/**
 * Cancels one of the demo vault's schedules through a running API, signing the cancellation with the
 * owner's key as a wallet would. Its paid runs stay paid.
 *
 *   VELTRIN_API=https://api.example pnpm gate scripts/demo/cancel-schedule.ts <schedule id>
 */
import { Keypair } from "@stellar/stellar-sdk";
import { requireEnv } from "@veltrin/chains/util";
import { sign } from "../gates/lib/api.ts";

const api = requireEnv("VELTRIN_API").replace(/\/$/, "");
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const [schedule] = process.argv.slice(2);
if (!schedule) throw new Error("name the schedule to cancel");

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${api}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const reply: unknown = await response.json();
  if (!response.ok) throw new Error(`POST ${path} answered ${response.status}: ${JSON.stringify(reply)}`);
  return reply as T;
}

const asked = await post<{ transaction: string }>(`/schedules/${schedule}/cancel`, {});
const cancelled = await post<{ id: string; cancelled: boolean; claimedTotal: string; runs: { dueOn: string; status: string }[] }>(`/schedules/${schedule}/cancel/confirm`, {
  transaction: sign(asked.transaction, owner),
});
console.log(JSON.stringify({ schedule: cancelled.id, cancelled: cancelled.cancelled, claimedTotal: cancelled.claimedTotal, runs: cancelled.runs }, null, 2));
