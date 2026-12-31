/**
 * What a gate needs to go through Veltrin's deployed API the way the app does: its JSON routes, its fee
 * relay for a smart account's calls, and the account that paid a transaction's fee, read from the chain.
 */
import { scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { server } from "@veltrin/chains/stellar";
import { assert } from "@veltrin/chains/util";
import { retried } from "./policy-run.ts";
import { isTransient, isUnsent, retrying } from "./steady.ts";
import { signAccountEntry, type Ed25519Signer } from "./smart-account.ts";

export const LIVE_API = process.env.VELTRIN_API || "https://api.veltrin.xyz";
const API_TIMEOUT_MS = 90_000;
/** About five minutes of ledgers for a signature the relay sends at once. */
const SIGNATURE_LEDGERS = 60;

export interface Relayed {
  hash: string;
  ledger: number;
  /** The call's return value, as native values. */
  returned: unknown;
  /** The account that paid the fee: the relay's. */
  payer: string;
}

/** A read is asked again through any network failure, a write only while no connection was made. */
export async function liveApi<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const ask = async (): Promise<{ ok: boolean; status: number; text: string }> => {
    const response = await fetch(`${LIVE_API}${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    return { ok: response.ok, status: response.status, text: await response.text() };
  };
  const { ok, status, text } = await retrying(`${method} ${path}`, ask, method === "GET" ? isTransient : isUnsent, {
    log: ({ call, detail }) => console.error(`${call}: ${detail}`),
  });
  assert(ok, `${method} ${path} answered ${status}: ${text}`);
  return JSON.parse(text) as T;
}

/** The account that paid a transaction's fee. */
export async function feeSourceOf(hash: string): Promise<string> {
  const found = await retried(`reading ${hash}`, () => server._getTransaction(hash));
  assert(found.envelopeXdr !== undefined, `${hash} has no envelope`);
  const transaction = TransactionBuilder.fromXDR(found.envelopeXdr, STELLAR.passphrase);
  return "feeSource" in transaction ? transaction.feeSource : transaction.source;
}

/** Signs the account's auth entries the API built with `signer` under rule `ruleId`, and sends them through the API's fee relay. */
export async function relayAs(signer: Ed25519Signer, ruleId: number, built: { func: string; auth: string[] }): Promise<Relayed> {
  const expiration = (await retried("reading the ledger", () => server.getLatestLedger())).sequence + SIGNATURE_LEDGERS;
  const auth = built.auth.map((entry) => signAccountEntry(xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"), signer, ruleId, expiration).toXdr("base64"));
  const { data } = await liveApi<{ data: { hash: string; status: string; ledger?: number } }>("POST", "/relay", { func: built.func, auth });
  assert(data.status === "SUCCESS" && data.ledger !== undefined, `the relay's ${data.hash} ended ${data.status}`);
  const found = await retried(`reading ${data.hash}`, () => server.getTransaction(data.hash));
  assert(found.status === "SUCCESS", `${data.hash} isn't a successful transaction`);
  return { hash: data.hash, ledger: data.ledger, returned: found.returnValue ? scValToNative(found.returnValue) : null, payer: await feeSourceOf(data.hash) };
}
