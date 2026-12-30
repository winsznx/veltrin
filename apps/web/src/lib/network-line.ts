import type { Status } from "./api.ts";

export type Network = { tone: "live" | "wait" | "down"; label: string };

/** Whether the API can reach Stellar testnet, as the line under the rail says it. */
export function networkOf(status: Pick<Status, "stellar"> | undefined, failed: boolean): Network {
  if (status) return status.stellar.healthy ? { tone: "live", label: "Live" } : { tone: "wait", label: "Catching up" };
  if (failed) return { tone: "down", label: "Can't reach Veltrin" };
  return { tone: "wait", label: "Checking" };
}
