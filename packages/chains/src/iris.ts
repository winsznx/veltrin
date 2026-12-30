import { assert, sleep } from "./util.ts";
import { IRIS_URL } from "./network.ts";
import { remembered } from "./remembered.ts";

const POLL_MS = 2_000;
const TIMEOUT_MS = 10_000;
/** Circle allows 40 requests a second and blocks for five minutes past that, so a route's fee is asked for once a minute at most. */
const FEE_FRESH_MS = 60_000;
/** How long the last fee stands in while Circle doesn't answer. The burn caps the fee at what was quoted, so one that rose since is never charged, though Circle may then leave the mint to the worker. */
const FEE_KEPT_MS = 10 * 60_000;
const FEE_PAUSE_MS = 5_000;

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
  destinationMintTxHash?: string | null;
  /** Why Circle isn't attesting a fast burn at the fast speed, such as `insufficient_allowance_available`. */
  delayReason?: string | null;
  [field: string]: unknown;
}

/** Circle asked us to slow down. */
export class RateLimited extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super("Circle's attestation service is rate limiting us");
    this.retryAfterMs = retryAfterMs;
  }
}

async function request(path: string, method: "GET" | "POST" = "GET"): Promise<Response> {
  const response = await fetch(`${IRIS_URL}${path}`, { method, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (response.status === 429) throw new RateLimited(Number(response.headers.get("retry-after") ?? 300) * 1000);
  return response;
}

async function get<T>(path: string): Promise<T | undefined> {
  const response = await request(path);
  if (response.status === 404) return undefined;
  assert(response.ok, `Iris answered ${response.status} for ${path}`);
  return (await response.json()) as T;
}

const feeQuotes = remembered((path) => get<FeeQuote[]>(path), {
  freshMs: FEE_FRESH_MS,
  keepMs: FEE_KEPT_MS,
  pauseMs: (error) => (error instanceof RateLimited ? error.retryAfterMs : FEE_PAUSE_MS),
});

/** What Circle charges for a payout it also submits the destination mint of. */
export interface PayoutFees {
  /** For submitting the mint, in CCTP's six-decimal units. */
  forwardFee: bigint;
  /** For the burn itself, in possibly fractional basis points of what is burned. Zero on Stellar's routes today. */
  burnFeeBps: number;
}

export async function payoutFees(source: number, destination: number, threshold: number): Promise<PayoutFees> {
  const quotes = await feeQuotes(`/v2/burn/USDC/fees/${source}/${destination}?forward=true`);
  const quote = quotes?.find(({ finalityThreshold }) => finalityThreshold === threshold);
  assert(quote?.forwardFee !== undefined, "Circle quoted no forwarding fee for this route");
  return { forwardFee: BigInt(quote.forwardFee.high), burnFeeBps: quote.minimumFee };
}

/** Circle's fee for submitting the destination mint, in CCTP's six-decimal units. */
export const forwardFee = async (source: number, destination: number, threshold: number): Promise<bigint> => (await payoutFees(source, destination, threshold)).forwardFee;

/** Circle's protocol fee for a transfer at this finality, in possibly fractional basis points. */
export async function minimumFeeBps(source: number, destination: number, threshold: number): Promise<number> {
  const quotes = await feeQuotes(`/v2/burn/USDC/fees/${source}/${destination}`);
  const quote = quotes?.find(({ finalityThreshold }) => finalityThreshold === threshold);
  assert(quote !== undefined, "Circle quoted no fee for this route");
  return quote.minimumFee;
}

const ALLOWANCE_KEPT_MS = 60_000;
let allowance: { at: number; units: Promise<bigint | null> } | undefined;

/**
 * What Circle will still attest at the fast speed right now, across everyone, in CCTP units, read at
 * most once a minute. Null when Circle doesn't say, which is no reason not to ask for the fast speed.
 */
export function fastAllowance(now = Date.now()): Promise<bigint | null> {
  if (!allowance || now - allowance.at > ALLOWANCE_KEPT_MS) allowance = { at: now, units: readFastAllowance() };
  return allowance.units;
}

async function readFastAllowance(): Promise<bigint | null> {
  try {
    const body = await get<{ allowance: number }>("/v2/fastBurn/USDC/allowance");
    return body ? BigInt(Math.floor(body.allowance)) * 1_000_000n : null;
  } catch (error) {
    console.error("Circle's fast allowance unread", error);
    return null;
  }
}

/** Every CCTP message one burn transaction emitted. Empty until Circle has seen it. */
export async function fetchMessages(domain: number, hash: string): Promise<IrisMessage[]> {
  const body = await get<{ messages: IrisMessage[] }>(`/v2/messages/${domain}?transactionHash=${hash}`);
  return body?.messages ?? [];
}

/** Asks Circle for a fresh attestation of a message whose old one expired. The nonce stays the same. */
export async function reattest(nonce: string): Promise<void> {
  const response = await request(`/v2/reattest/${nonce}`, "POST");
  assert(response.ok, `Circle answered ${response.status} to a re-attestation request`);
}

/** Polls until `ready` accepts the message for this burn. A poll Circle doesn't answer in time is a missed poll. */
export async function waitForMessage(
  domain: number,
  hash: string,
  timeoutMs: number,
  ready: (message: IrisMessage) => boolean,
): Promise<IrisMessage> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    try {
      const [message] = await fetchMessages(domain, hash);
      if (message && ready(message)) return message;
      await sleep(POLL_MS);
    } catch (error) {
      if (error instanceof RateLimited) await sleep(error.retryAfterMs);
      else if (error instanceof DOMException && error.name === "TimeoutError") await sleep(POLL_MS);
      else throw error;
    }
  }
  throw new Error(`no matching CCTP message for ${hash} within ${timeoutMs} ms`);
}

export const isAttested = (message: IrisMessage) => message.status === "complete";
