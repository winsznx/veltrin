import { xdr, type Keypair } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER } from "@veltrin/chains/network";
import { policySchedule } from "@veltrin/chains/policy";
import { signAccountEntry } from "@veltrin/chains/smart-account";
import { server } from "@veltrin/chains/stellar";
import type { ScheduledPorts } from "./scheduled.ts";

/** About five minutes of ledgers for the scheduler's signature, longer than a quote lives. */
const SIGNATURE_LEDGERS = 60;
/** Submitting waits for the relay, which waits for the ledger. */
const API_TIMEOUT_MS = 90_000;

class ApiRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Scheduled payouts on testnet, through the API at `api`: the same quote, prepare and payment routes
 * an owner uses, so every check the API makes on a payment holds for these too. `reader` is any funded
 * account, which only simulates.
 */
export function testnetScheduledPorts(scheduler: Keypair, reader: string, api: string): ScheduledPorts {
  const signer = { verifier: ED25519_VERIFIER, key: scheduler };

  async function post<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${api}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    const answer = (await response.json()) as T & { error?: string };
    if (!response.ok) throw new ApiRefused(response.status, `${path} answered ${response.status}: ${answer.error ?? "no reason given"}`);
    return answer;
  }

  return {
    scheduler: Buffer.from(scheduler.rawPublicKey()).toString("hex"),
    schedule: (wallet, ruleId) => policySchedule(reader, wallet, ruleId),
    async pay(schedule, ruleId) {
      let quote;
      try {
        quote = await post<{ id: string; run: { dueOn: string } | null; plans: { kind: string; feasible: boolean; reasons: string[] }[] }>("/quotes", { schedule });
      } catch (error) {
        if (error instanceof ApiRefused && error.status === 409) return null;
        throw error;
      }
      const cash = quote.plans.find(({ kind }) => kind === "cash");
      if (!cash?.feasible) throw new Error(`the vault's cash can't pay this run: ${cash?.reasons.join("; ") ?? "no cash plan"}`);
      const prepared = await post<{ func: string; auth: string[] }>(`/quotes/${quote.id}/transaction`, { plan: "cash" });
      const expiration = (await server.getLatestLedger()).sequence + SIGNATURE_LEDGERS;
      const auth = prepared.auth.map((entry) => signAccountEntry(xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"), signer, ruleId, expiration).toXdr("base64"));
      const submitted = await post<{ transfer: string; sent: string }>("/payments", { quote: quote.id, auth });
      return { quote: quote.id, dueOn: quote.run?.dueOn ?? "", transfer: submitted.transfer, sent: submitted.sent };
    },
  };
}
