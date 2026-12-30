const RPC_TIMEOUT_MS = 5_000;

export interface Readiness {
  ready: boolean;
  database: { healthy: boolean };
  stellar: { healthy: boolean; ledger?: number; ledgerAgeSeconds?: number; error?: string };
}

/** A stalled network still answers, so readiness looks at the age of the newest ledger. */
const MAX_LEDGER_AGE_SECONDS = 60;

export async function checkReadiness(
  rpcUrl: string,
  queryDatabase: () => Promise<unknown>,
  now: () => number = Date.now,
): Promise<Readiness> {
  const [database, stellar] = await Promise.all([checkDatabase(queryDatabase), checkStellar(rpcUrl, now)]);
  return { ready: database.healthy && stellar.healthy, database, stellar };
}

/** A chain whose newest block is older than this has stalled, or its RPC has. */
const MAX_BLOCK_AGE_SECONDS = 5 * 60;

export interface ChainHealth {
  key: string;
  healthy: boolean;
  block?: number;
  blockAgeSeconds?: number;
}

/**
 * Whether each EVM chain's RPC answers with a recent block. The API still serves vaults, payouts from
 * cash and receipts without them, so one being down is shown and never makes the API unready.
 */
export function checkChains<Chain extends { key: string }>(chains: readonly Chain[], newestBlock: (chain: Chain) => Promise<{ number: bigint; timestamp: bigint }>, now: () => number = Date.now): Promise<ChainHealth[]> {
  return Promise.all(
    chains.map(async (chain) => {
      try {
        const { number, timestamp } = await newestBlock(chain);
        const blockAgeSeconds = Math.round(now() / 1000) - Number(timestamp);
        return { key: chain.key, healthy: blockAgeSeconds <= MAX_BLOCK_AGE_SECONDS, block: Number(number), blockAgeSeconds };
      } catch (error) {
        console.error(`${chain.key}'s RPC didn't answer`, error);
        return { key: chain.key, healthy: false };
      }
    }),
  );
}

async function checkDatabase(query: () => Promise<unknown>): Promise<Readiness["database"]> {
  try {
    await query();
    return { healthy: true };
  } catch (error) {
    console.error(error);
    return { healthy: false };
  }
}

async function checkStellar(rpcUrl: string, now: () => number): Promise<Readiness["stellar"]> {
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
    if (!result) return { healthy: false, error: error?.message ?? "no result" };

    const ledgerAgeSeconds = Math.round(now() / 1000) - Number(result.latestLedgerCloseTime);
    const healthy = result.status === "healthy" && ledgerAgeSeconds <= MAX_LEDGER_AGE_SECONDS;
    return { healthy, ledger: result.latestLedger, ledgerAgeSeconds };
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown";
    return { healthy: false, error: reason };
  }
}
