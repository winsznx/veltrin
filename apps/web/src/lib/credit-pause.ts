import type { PriceCheck } from "./api.ts";

const MINUTE = 60;

/** Why new credit is paused and what reopens it, in plain words. */
export interface CreditPause {
  why: string;
  next: string;
}

/** A price's age as hours and minutes, never less than a minute: "2 h 5 min", "45 min". */
export function priceAge(seconds: number): string {
  const minutes = Math.max(1, Math.floor(seconds / MINUTE));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${minutes} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

/**
 * Why the API won't open new credit, or null while the prices check out. When every blocked asset is
 * blocked only because no independent feed has a recent price, it says how old each feed's price is
 * and that credit opens once they update. A blocker that no asset carries, such as a retired pool,
 * doesn't go away with new prices, so it promises nothing.
 */
export function creditPause(prices: PriceCheck): CreditPause | null {
  if (prices.ok) return null;
  const blocked = prices.assets.filter(({ blockers }) => blockers.length > 0);
  const lasting = prices.blockers.filter((blocker) => !blocked.some(({ blockers }) => blockers.includes(blocker)));
  const onlyStale = blocked.length > 0 && blocked.every(({ feeds, blockers }) => blockers.length === 1 && feeds.length > 0 && feeds.every(({ fresh, ageSeconds }) => !fresh && ageSeconds !== null));
  const cash = "Paying from cash still works.";
  if (onlyStale && lasting.length === 0) {
    const stale = blocked.flatMap(({ symbol, feeds }) => feeds.map(({ source, ageSeconds }) => ({ source, text: `${source} last updated its ${symbol} price ${priceAge(ageSeconds ?? 0)} ago` })));
    const sources = [...new Set(stale.map(({ source }) => source))].join(" and ");
    return {
      why: `${sentence(stale.map(({ text }) => text).join(", and "))} It should update at least once a day, so there's nothing recent to check the pool's price against.`,
      next: `Credit opens again once ${sources} updates. ${cash}`,
    };
  }
  const why = [...new Set(prices.blockers)].map(sentence).join(" ");
  return { why, next: lasting.length > 0 ? cash : `Credit opens again once the prices check out. ${cash}` };
}
