/**
 * Lets a gate ride out the public testnet: dropped connections, timeouts, busy nodes and a node that
 * answers from a stale view. Only the network is retried. A JSON-RPC error, a failed simulation, a
 * rejected transaction or a refused auth comes back as the node gave it, so the gate still stops on it.
 * Every retry and fallback is written to the run's network log.
 */
import { TransactionBuilder, xdr, type rpc } from "@stellar/stellar-sdk";
import { sleep } from "@veltrin/chains/util";

export interface NetworkEvent {
  at: string;
  kind: "retry" | "fallback" | "recovered";
  call: string;
  detail: string;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: Record<string, unknown>;
  error?: unknown;
}

export type Post = (url: string, body: JsonRpcRequest) => Promise<JsonRpcResponse>;

/** The node answered with a status that means "try again", not with an answer. */
export class TransientHttpError extends Error {}

const REQUEST_TIMEOUT_MS = 15_000;
const ATTEMPTS = 5;
const FIRST_WAIT_MS = 1_000;

const message = (error: unknown): string => (error instanceof Error ? error.message.split("\n")[0]! : String(error));

/** Timeouts, dropped connections, a malformed body and 429 or 5xx answers. Nothing a contract decides. */
export function isTransient(error: unknown): boolean {
  if (error instanceof TransientHttpError) return true;
  if (error instanceof DOMException) return error.name === "TimeoutError" || error.name === "AbortError";
  return error instanceof TypeError || error instanceof SyntaxError;
}

/** The connection was never made, so nothing reached the server and even a write can be sent again. */
export function isUnsent(error: unknown): boolean {
  const cause = error instanceof TypeError ? error.cause : undefined;
  return cause instanceof Error && "code" in cause && ["UND_ERR_CONNECT_TIMEOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"].includes(String(cause.code));
}

export async function postJson(url: string, body: JsonRpcRequest): Promise<JsonRpcResponse> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 429 || response.status >= 500) throw new TransientHttpError(`${new URL(url).host} answered ${response.status}`);
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return (await response.json()) as JsonRpcResponse;
}

export interface SteadyOptions {
  log: (event: Omit<NetworkEvent, "at">) => void;
  attempts?: number;
  firstWaitMs?: number;
  pause?: (ms: number) => Promise<void>;
}

/** Runs `ask` up to `attempts` times, doubling the wait each time, while it fails with an error `transient` accepts. */
export async function retrying<T>(call: string, ask: () => Promise<T>, transient: (error: unknown) => boolean, options: SteadyOptions): Promise<T> {
  const { log, attempts = ATTEMPTS, firstWaitMs = FIRST_WAIT_MS, pause = sleep } = options;
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask();
    } catch (error) {
      if (attempt >= attempts || !transient(error)) throw error;
      const waitMs = firstWaitMs * 2 ** (attempt - 1);
      log({ kind: "retry", call, detail: `${message(error)}; attempt ${attempt} of ${attempts}, asking again in ${waitMs} ms` });
      await pause(waitMs);
    }
  }
}

export interface RelayOptions extends SteadyOptions {
  primary: string;
  fallback: string;
  passphrase: string;
  post?: Post;
}

const accountKeys = (keys: string[]): string[] => keys.filter((key) => xdr.LedgerKey.fromXDR(key, "base64").type === "account");

/** A JSON-RPC relay to `primary` that retries the network and asks `fallback` before believing an account is missing. */
export function steadyRelay(options: RelayOptions): (body: JsonRpcRequest) => Promise<JsonRpcResponse> {
  const { primary, fallback, passphrase, log, post = postJson } = options;
  const ask = (url: string, body: JsonRpcRequest) => retrying(body.method, () => post(url, body), isTransient, options);

  async function readEntries(body: JsonRpcRequest): Promise<JsonRpcResponse> {
    const answer = await ask(primary, body);
    const requested = (body.params?.keys as string[] | undefined) ?? [];
    const found = new Set(((answer.result?.entries as { key: string }[] | undefined) ?? []).map(({ key }) => key));
    const missing = accountKeys(requested.filter((key) => !found.has(key)));
    if (answer.error !== undefined || missing.length === 0) return answer;
    const second = await ask(fallback, body);
    const secondFound = new Set(((second.result?.entries as { key: string }[] | undefined) ?? []).map(({ key }) => key));
    const recovered = missing.filter((key) => secondFound.has(key)).length;
    log({
      kind: "fallback",
      call: body.method,
      detail: `${new URL(primary).host} had no entry for ${missing.length} account(s); ${new URL(fallback).host} had ${recovered}`,
    });
    return recovered > 0 ? second : answer;
  }

  /** Sending the same signed envelope again is safe: it has the same hash, so it can land at most once. */
  async function send(body: JsonRpcRequest): Promise<JsonRpcResponse> {
    const envelope = body.params?.transaction as string;
    const hash = Buffer.from(TransactionBuilder.fromXDR(envelope, passphrase).hash()).toString("hex");
    const { attempts = ATTEMPTS, firstWaitMs = FIRST_WAIT_MS, pause = sleep } = options;
    const pending = (latest: JsonRpcResponse["result"]): JsonRpcResponse => ({
      jsonrpc: "2.0",
      id: body.id,
      result: { status: "PENDING", hash, latestLedger: latest?.latestLedger, latestLedgerCloseTime: latest?.latestLedgerCloseTime },
    });
    const landed = async (): Promise<JsonRpcResponse["result"] | undefined> => {
      const found = await ask(primary, { jsonrpc: "2.0", id: body.id, method: "getTransaction", params: { hash } });
      return found.result && found.result.status !== "NOT_FOUND" ? found.result : undefined;
    };

    let resent = false;
    for (let attempt = 1; ; attempt++) {
      const last = attempt >= attempts;
      const waitMs = firstWaitMs * 2 ** (attempt - 1);
      let answer: JsonRpcResponse;
      try {
        answer = await post(primary, body);
      } catch (error) {
        if (last || !isTransient(error)) throw error;
        log({ kind: "retry", call: "sendTransaction", detail: `${message(error)} sending ${hash}; attempt ${attempt} of ${attempts}, checking before sending again in ${waitMs} ms` });
        await pause(waitMs);
        const result = await landed();
        if (result) {
          log({ kind: "recovered", call: "sendTransaction", detail: `${hash} reached the ledger with status ${String(result.status)}, so it isn't sent again` });
          return pending(result);
        }
        resent = true;
        continue;
      }
      const status = answer.result?.status;
      if (status === "TRY_AGAIN_LATER" && !last) {
        log({ kind: "retry", call: "sendTransaction", detail: `the node was busy with ${hash}; attempt ${attempt} of ${attempts}, sending again in ${waitMs} ms` });
        await pause(waitMs);
        resent = true;
        continue;
      }
      if (resent && status === "DUPLICATE") {
        log({ kind: "recovered", call: "sendTransaction", detail: `the node already held ${hash} from an earlier send` });
        return pending(answer.result);
      }
      if (resent && status === "ERROR") {
        const result = await landed();
        if (result) {
          log({ kind: "recovered", call: "sendTransaction", detail: `${hash} had already reached the ledger with status ${String(result.status)}` });
          return pending(result);
        }
      }
      return answer;
    }
  }

  return (body) => {
    if (body.method === "sendTransaction") return send(body);
    if (body.method === "getLedgerEntries") return readEntries(body);
    return ask(primary, body);
  };
}

/** Sends every call `server` makes through `relay`, so the shared helpers built on it ride out the network too. */
export function routeThrough(server: rpc.Server, relay: (body: JsonRpcRequest) => Promise<JsonRpcResponse>): void {
  server.httpClient.interceptors.request.use((config) => ({
    ...config,
    adapter: async (sent) => ({
      data: await relay((typeof sent.data === "string" ? JSON.parse(sent.data) : sent.data) as JsonRpcRequest),
      headers: {},
      config: sent,
      status: 200,
      statusText: "OK",
    }),
  }));
}
