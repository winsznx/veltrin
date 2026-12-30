/**
 * Checks the pool's prices before any new credit. The pool's oracle stays the price that decides
 * health. These checks only decide whether to trust it enough to lend right now.
 *
 * An independent price may be hours old and still current, because its feed writes again as soon as
 * the price moves by its deviation. While that feed runs, its price is within the deviation of the
 * market (0.5% for XLM on RedStone), so a pool price more than about 2.5% wrong always crosses the 2%
 * gap. If the feed stops and the market moves, the pool's correct price drifts from the old one and
 * credit stops, which is the safe side. What this can't catch is a wrong pool price that happens to
 * match a stopped feed's old one, for as long as that feed's age limit.
 */

const BASIS_POINTS = 10_000n;
const MAX_DECIMALS = 18;

export interface PriceQuote {
  price: bigint;
  decimals: number;
  /** Unix seconds. */
  timestamp: number;
}

export interface IndependentFeed {
  source: string;
  /** Null when the feed has no price for the asset. */
  quote: PriceQuote | null;
  /** Older than this, the feed no longer counts as a second opinion. Set per feed by how often it publishes. */
  maxAgeSeconds: number;
}

export interface AssetPrices {
  asset: string;
  symbol: string;
  /**
   * How many fresh independent prices credit against this asset needs. The pool sets it: a feed its
   * oracle reads is no second opinion on it, so a pool that reads Reflector leaves RedStone alone.
   */
  needed: number;
  pool: PriceQuote | null;
  independent: IndependentFeed[];
}

export interface PricePolicy {
  /** Older than this, the pool's own price is too old to lend on. */
  poolMaxAgeSeconds: number;
  /** The widest gap allowed between the pool's price and any fresh independent price. */
  maxGapBps: number;
}

/**
 * The oracle-aggregator that prices the pool gives no price at all once Reflector's is over 900 seconds
 * old, so there the missing price is what stops credit. The same limit here holds for a pool whose
 * oracle keeps answering with an old one.
 */
export const PRICE_POLICY: PricePolicy = { poolMaxAgeSeconds: 15 * 60, maxGapBps: 200 };

export interface FeedComparison {
  source: string;
  ageSeconds: number | null;
  fresh: boolean;
  /** Positive when the independent price is above the pool's. */
  gapBps: number | null;
}

export interface AssetCheck {
  asset: string;
  symbol: string;
  poolAgeSeconds: number | null;
  feeds: FeedComparison[];
  blockers: string[];
}

export interface PriceCheck {
  checkedAt: number;
  ok: boolean;
  blockers: string[];
  assets: AssetCheck[];
}

const hasSaneDecimals = ({ decimals }: PriceQuote) => Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_DECIMALS;

/**
 * Basis points from `reference` to `other`, comparing at full precision whatever their decimals.
 * The size of the gap rounds up, so a gap is never reported smaller than it is.
 */
export function gapBps(reference: PriceQuote, other: PriceQuote): number {
  const left = reference.price * 10n ** BigInt(other.decimals);
  const right = other.price * 10n ** BigInt(reference.decimals);
  const size = right >= left ? right - left : left - right;
  const bps = Number((size * BASIS_POINTS + left - 1n) / left);
  return right >= left ? bps : -bps;
}

function checkAsset({ asset, symbol, needed, pool, independent }: AssetPrices, now: number, policy: PricePolicy): AssetCheck {
  const blockers: string[] = [];
  const block = (reason: string) => blockers.push(`${symbol}: ${reason}`);
  const poolAgeSeconds = pool ? now - pool.timestamp : null;

  if (!pool || pool.price <= 0n) block("the pool's oracle has no price");
  else if (!hasSaneDecimals(pool)) block("the pool's oracle reports impossible decimals");
  else if (poolAgeSeconds! > policy.poolMaxAgeSeconds) block("the pool's price is out of date");

  const reference = blockers.length === 0 ? pool : null;
  const feeds = independent.map(({ source, quote, maxAgeSeconds }): FeedComparison => {
    if (!quote || quote.price <= 0n || !hasSaneDecimals(quote)) return { source, ageSeconds: null, fresh: false, gapBps: null };
    const ageSeconds = now - quote.timestamp;
    return { source, ageSeconds, fresh: ageSeconds <= maxAgeSeconds, gapBps: reference ? gapBps(reference, quote) : null };
  });
  const fresh = feeds.filter((feed) => feed.fresh);
  if (!Number.isInteger(needed) || needed < 1) block("no independent price is configured to compare");
  else if (fresh.length === 0) block("no independent price is recent enough to compare");
  else if (fresh.length < needed) block(`only ${fresh.length} independent price is recent enough, and credit against it needs ${needed}`);
  for (const feed of fresh) {
    if (feed.gapBps !== null && Math.abs(feed.gapBps) > policy.maxGapBps) {
      block(`the pool's price is ${Math.abs(feed.gapBps)} basis points from ${feed.source}`);
    }
  }
  return { asset, symbol, poolAgeSeconds, feeds, blockers };
}

export function checkPrices(assets: AssetPrices[], now: number, policy: PricePolicy = PRICE_POLICY): PriceCheck {
  const checked = assets.map((asset) => checkAsset(asset, now, policy));
  const blockers = checked.flatMap((asset) => asset.blockers);
  return { checkedAt: now, ok: blockers.length === 0, blockers, assets: checked };
}
