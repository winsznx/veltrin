import { assert, sleep } from "./evidence.ts";
import { IRIS_URL } from "./network.ts";

const POLL_MS = 2_000;

interface FeeQuote {
  finalityThreshold: number;
  minimumFee: number;
  forwardFee?: { low: number; med: number; high: number };
}

export interface IrisMessage {
  status: string;
  message: `0x${string}`;
  attestation: `0x${string}`;
  forwardState?: string | null;
  forwardTxHash?: `0x${string}` | null;
  [field: string]: unknown;
}

async function get<T>(path: string): Promise<T | undefined> {
  const response = await fetch(`${IRIS_URL}${path}`);
  if (response.status === 404) return undefined;
  if (response.status === 429) {
    await sleep(Number(response.headers.get("retry-after") ?? 5) * 1000);
    return undefined;
  }
  assert(response.ok, `Iris answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

/** Circle's fee for submitting the destination mint, in CCTP's six-decimal units. */
export async function forwardFee(source: number, destination: number, threshold: number): Promise<bigint> {
  const quotes = await get<FeeQuote[]>(`/v2/burn/USDC/fees/${source}/${destination}?forward=true`);
  const fee = quotes?.find((quote) => quote.finalityThreshold === threshold)?.forwardFee;
  assert(fee !== undefined, "Circle quoted no forwarding fee for this route");
  return BigInt(fee.high);
}

/** Polls until `ready` accepts the message for this burn. */
export async function waitForMessage(
  domain: number,
  hash: string,
  timeoutMs: number,
  ready: (message: IrisMessage) => boolean,
): Promise<IrisMessage> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const body = await get<{ messages: IrisMessage[] }>(`/v2/messages/${domain}?transactionHash=${hash}`);
    const message = body?.messages[0];
    if (message && ready(message)) return message;
    await sleep(POLL_MS);
  }
  throw new Error(`no matching CCTP message for ${hash} within ${timeoutMs} ms`);
}

export const isAttested = (message: IrisMessage) => message.status === "complete";
