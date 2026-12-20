const RPC_TIMEOUT_MS = 5_000;

export interface Readiness {
  ready: boolean;
  stellar: { healthy: boolean; ledger?: number; ledgerAgeSeconds?: number; error?: string };
}

/** A stalled network still answers, so readiness looks at the age of the newest ledger. */
const MAX_LEDGER_AGE_SECONDS = 60;

export async function checkReadiness(rpcUrl: string, now: () => number = Date.now): Promise<Readiness> {
  try {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });
    const { result, error } = (await response.json()) as {
      result?: { status: string; latestLedger: number; latestLedgerCloseTime: string };
      error?: { message: string };
    };
    if (!result) return { ready: false, stellar: { healthy: false, error: error?.message ?? "no result" } };

    const ledgerAgeSeconds = Math.round(now() / 1000) - Number(result.latestLedgerCloseTime);
    const healthy = result.status === "healthy" && ledgerAgeSeconds <= MAX_LEDGER_AGE_SECONDS;
    return { ready: healthy, stellar: { healthy, ledger: result.latestLedger, ledgerAgeSeconds } };
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown";
    return { ready: false, stellar: { healthy: false, error: reason } };
  }
}
