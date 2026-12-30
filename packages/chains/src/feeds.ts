import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { AssetPrices, IndependentFeed } from "@veltrin/domain/prices";
import type { PoolReading } from "./blend.ts";
import { STELLAR, type PriceFeed, type SecondOpinions } from "./network.ts";
import { read } from "./stellar.ts";

/** Reflector's testnet feed of external prices. It publishes every `resolution` seconds. */
const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REFLECTOR_MISSED_ROUNDS = 3;
/** RedStone's testnet adapter. Its prices carry eight decimals. */
const REDSTONE = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
const REDSTONE_DECIMALS = 8;
const HOUR_SECONDS = 60 * 60;
/**
 * RedStone writes a price when it moves by the feed's deviation or when its heartbeat runs out, so a
 * quiet feed up to a heartbeat old still says the price hasn't moved. From RedStone's own manifest for
 * the adapter above, read on 30 Dec 2026 at commit 97884e9:
 * https://github.com/redstone-finance/redstone-oracles-monorepo/blob/97884e9448b5fcc4e2747b7c07a7f3390cb399f1/packages/relayer-remote-config/main/relayer-manifests-non-evm/stellarTestnetMultiFeed.json
 * XLM moves 0.5% or 24 hours pass. USDC moves 0.1% or 12 hours pass.
 */
const REDSTONE_HEARTBEAT_SECONDS = { XLM: 24 * HOUR_SECONDS, USDC: 12 * HOUR_SECONDS };
/** Heartbeat writes on this adapter landed at most 10 seconds late from 23 to 30 Dec 2026. An hour leaves room for one that has to be retried. */
const REDSTONE_LATE_SECONDS = HOUR_SECONDS;
const MILLISECONDS = 1000;

type FeedSymbol = keyof typeof REDSTONE_HEARTBEAT_SECONDS;

const ASSETS: Record<string, { symbol: FeedSymbol; stable: boolean }> = {
  [STELLAR.xlm]: { symbol: "XLM", stable: false },
  [STELLAR.usdc]: { symbol: "USDC", stable: true },
};

/** How old RedStone's price may be before its relayer has missed its own heartbeat. */
export const redstoneMaxAge = (symbol: FeedSymbol): number => REDSTONE_HEARTBEAT_SECONDS[symbol] + REDSTONE_LATE_SECONDS;

async function reflector(reader: string, symbol: string): Promise<IndependentFeed> {
  const call = <T>(method: string, args: xdr.ScVal[] = []) => read<T>(reader, { contract: REFLECTOR, method, args });
  const [decimals, resolution, quote] = await Promise.all([
    call<number>("decimals"),
    call<number>("resolution"),
    call<{ price: bigint; timestamp: bigint } | undefined>("lastprice", [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]),
    ]),
  ]);
  return {
    source: "Reflector",
    quote: quote ? { price: quote.price, decimals, timestamp: Number(quote.timestamp) } : null,
    maxAgeSeconds: resolution * REFLECTOR_MISSED_ROUNDS,
  };
}

async function redstone(reader: string, symbol: FeedSymbol): Promise<IndependentFeed> {
  const [data] = await read<{ price: bigint; package_timestamp: bigint }[]>(reader, {
    contract: REDSTONE,
    method: "read_price_data",
    args: [xdr.ScVal.scvVec([nativeToScVal(symbol, { type: "string" })])],
  });
  return {
    source: "RedStone",
    quote: data
      ? { price: data.price, decimals: REDSTONE_DECIMALS, timestamp: Math.floor(Number(data.package_timestamp) / MILLISECONDS) }
      : null,
    maxAgeSeconds: redstoneMaxAge(symbol),
  };
}

/** A feed that cannot be read counts as missing, never as agreeing. */
async function orMissing(source: string, feed: Promise<IndependentFeed>): Promise<IndependentFeed> {
  try {
    return await feed;
  } catch (error) {
    console.error(`${source} could not be read`, error);
    return { source, quote: null, maxAgeSeconds: 0 };
  }
}

/** The prices a pool's oracle gave and the decimals they're in, as `readPool` returns them. */
export type OracleReading = Pick<PoolReading, "prices"> & { pool: Pick<PoolReading["pool"], "priceDecimals"> };

/** The pool's price and every price independent of its oracle, for each asset, ready for `checkPrices`. */
export async function readPrices(reader: string, reading: OracleReading, assets: string[], pool: SecondOpinions): Promise<AssetPrices[]> {
  const feed = (source: PriceFeed, symbol: FeedSymbol): Promise<IndependentFeed> =>
    orMissing(source, source === "Reflector" ? reflector(reader, symbol) : redstone(reader, symbol));
  return Promise.all(
    assets.map(async (asset) => {
      const known = ASSETS[asset];
      if (!known) throw new Error(`no independent feed is configured for ${asset}`);
      const { symbol, stable } = known;
      const price = reading.prices[asset];
      return {
        asset,
        symbol,
        needed: stable ? 1 : pool.collateralNeeds,
        pool: price ? { price: price.price, decimals: reading.pool.priceDecimals, timestamp: price.timestamp } : null,
        independent: await Promise.all(pool.secondOpinions.map((source) => feed(source, symbol))),
      };
    }),
  );
}
