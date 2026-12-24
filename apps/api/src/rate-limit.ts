import type { IncomingMessage } from "node:http";

export interface Limit {
  /** Requests allowed at once from one client. */
  burst: number;
  /** Requests a client earns back per minute. */
  perMinute: number;
}

/** Past this many clients, ones whose allowance has fully refilled are forgotten. */
const MAX_TRACKED = 10_000;

/** A token bucket per client: each request spends one token and tokens refill at a steady rate. */
export class RateLimiter {
  readonly #limit: Limit;
  readonly #buckets = new Map<string, { tokens: number; at: number }>();

  constructor(limit: Limit) {
    this.#limit = limit;
  }

  /** Spends one token for `client`. Returns 0 if allowed, or the seconds until it would be. */
  take(client: string, now = Date.now()): number {
    const { burst, perMinute } = this.#limit;
    const perMs = perMinute / 60_000;
    const bucket = this.#buckets.get(client) ?? { tokens: burst, at: now };
    bucket.tokens = Math.min(burst, bucket.tokens + (now - bucket.at) * perMs);
    bucket.at = now;
    if (!this.#buckets.has(client)) this.#forgetFull(now);
    this.#buckets.set(client, bucket);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 0;
    }
    return Math.ceil((1 - bucket.tokens) / perMs / 1000);
  }

  #forgetFull(now: number): void {
    if (this.#buckets.size < MAX_TRACKED) return;
    const perMs = this.#limit.perMinute / 60_000;
    for (const [client, { tokens, at }] of this.#buckets) {
      if (tokens + (now - at) * perMs >= this.#limit.burst) this.#buckets.delete(client);
    }
  }
}

/**
 * The client's address. The API only listens on loopback behind Caddy, which replaces any
 * X-Forwarded-For a client sends with the address it saw, so the header is the client.
 */
export function clientOf(request: IncomingMessage): string {
  const forwarded = request.headers["x-forwarded-for"];
  const header = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded;
  const last = header?.split(",").at(-1)?.trim();
  return last || request.socket.remoteAddress || "unknown";
}
