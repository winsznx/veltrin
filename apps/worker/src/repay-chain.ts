import { rpc, xdr, type Keypair } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER } from "@veltrin/chains/network";
import { policySchedule } from "@veltrin/chains/policy";
import { entryAddress, signAccountEntry } from "@veltrin/chains/smart-account";
import { arg, buildForSigners, read, server } from "@veltrin/chains/stellar";
import { requestDigest } from "@veltrin/store/sponsored";
import { lostAfter, type RepayPorts } from "./repay.ts";

/** About five minutes of ledgers for the scheduler's signature, longer than the relayed transaction lives. */
const SIGNATURE_LEDGERS = 60;
/** The relay waits for the ledger's verdict, which can take a while when the network is slow. */
const RELAY_TIMEOUT_MS = 90_000;

/**
 * Repayment on testnet. `reader` is any funded account, which only simulates. `relay` is the API's fee
 * relay, which pays the fee, so the scheduler key needs no XLM and signs nothing but the account's auth.
 */
export function testnetRepayPorts(scheduler: Keypair, reader: string, relay: string): RepayPorts {
  const signer = { verifier: ED25519_VERIFIER, key: scheduler };
  return {
    scheduler: Buffer.from(scheduler.rawPublicKey()).toString("hex"),
    schedule: (wallet, ruleId) => policySchedule(reader, wallet, ruleId),
    async owed(vault) {
      const [cash, debt] = await Promise.all([read<bigint>(reader, { contract: vault, method: "cash" }), read<bigint>(reader, { contract: vault, method: "debt" })]);
      return { cash, debt };
    },
    async prepare(wallet, vault, ruleId, amount) {
      const built = await buildForSigners(reader, { contract: vault, method: "repay", args: [arg.i128(amount)] });
      const entries = built.auth.map((entry) => xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"));
      const strangers = entries.map(entryAddress).filter((address) => address !== wallet);
      if (strangers.length > 0) throw new Error(`the repayment also needs authorization from ${strangers.join(", ")}`);
      const expiration = (await server.getLatestLedger()).sequence + SIGNATURE_LEDGERS;
      const auth = entries.map((entry) => signAccountEntry(entry, signer, ruleId, expiration).toXdr("base64"));
      return {
        request: requestDigest(built.func, auth),
        async send() {
          const response = await fetch(relay, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ func: built.func, auth }),
            signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
          });
          const body = (await response.json()) as { data?: { hash: string; ledger?: number }; error?: string };
          if (!response.ok || !body.data) throw new Error(`the relay refused the repayment with ${response.status}: ${body.error ?? "no reason given"}`);
          return { hash: body.data.hash, ledger: body.data.ledger ?? null };
        },
      };
    },
    async outcome(hash, sentAt, now) {
      const found = await server.getTransaction(hash);
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return { status: "landed", ledger: found.ledger };
      if (found.status === rpc.Api.GetTransactionStatus.FAILED) return { status: "failed", ledger: found.ledger };
      return lostAfter(sentAt, now) ? { status: "failed", ledger: null } : null;
    },
  };
}
