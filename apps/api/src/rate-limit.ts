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
 * The client's address. Behind a proxy that sets X-Forwarded-For, such as the Caddy block in
 * `deploy/Caddyfile.example`, pass `trustProxy` and the last address in the header is the client.
 * Without one, a client could send a new header on every request, so only the socket counts.
 */
export function clientOf(request: IncomingMessage, trustProxy: boolean): string {
  if (!trustProxy) return request.socket.remoteAddress ?? "unknown";
  const forwarded = request.headers["x-forwarded-for"];
  const header = Array.isArray(forwarded) ? forwarded.at(-1) : forwarded;
  const last = header?.split(",").at(-1)?.trim();
  return last || request.socket.remoteAddress || "unknown";
}

const DAY_MS = 86_400_000;

/**
 * A few of something per client over a rolling day, such as new accounts. It lives in memory, like the
 * rate limits, so it keeps no client addresses anywhere, and a restart starts every client afresh.
 */
export class DailyAllowance {
  readonly #perDay: number;
  readonly #taken = new Map<string, number[]>();

  constructor(perDay: number) {
    this.#perDay = perDay;
  }

  /** Takes one for `client` at `now` and says yes, or says no if it has had its day's worth. */
  take(client: string, now = Date.now()): boolean {
    const recent = (this.#taken.get(client) ?? []).filter((at) => now - at < DAY_MS);
    if (!this.#taken.has(client)) this.#forgetOld(now);
    this.#taken.set(client, recent);
    if (recent.length >= this.#perDay) return false;
    recent.push(now);
    return true;
  }

  /** Whether `client` has had its day's worth at `now`. Takes nothing. */
  spent(client: string, now = Date.now()): boolean {
    return (this.#taken.get(client) ?? []).filter((at) => now - at < DAY_MS).length >= this.#perDay;
  }

  /** Gives back the one taken at `at`, for something that never happened. */
  giveBack(client: string, at: number): void {
    const recent = this.#taken.get(client);
    const index = recent?.indexOf(at) ?? -1;
    if (index >= 0) recent?.splice(index, 1);
  }

  #forgetOld(now: number): void {
    if (this.#taken.size < MAX_TRACKED) return;
    for (const [client, times] of this.#taken) if (times.every((at) => now - at >= DAY_MS)) this.#taken.delete(client);
  }
}
