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
/** RedStone publishes when a price moves, so a quiet stablecoin can go hours without an update. */
const REDSTONE_STABLE_MAX_AGE_SECONDS = 24 * 60 * 60;
/** Anything that isn't a stablecoin moves, so an old RedStone price for it is no second opinion. */
const REDSTONE_MAX_AGE_SECONDS = 2 * 60 * 60;
const MILLISECONDS = 1000;

const ASSETS: Record<string, { symbol: string; stable: boolean }> = {
  [STELLAR.xlm]: { symbol: "XLM", stable: false },
  [STELLAR.usdc]: { symbol: "USDC", stable: true },
};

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

async function redstone(reader: string, symbol: string, stable: boolean): Promise<IndependentFeed> {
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
    maxAgeSeconds: stable ? REDSTONE_STABLE_MAX_AGE_SECONDS : REDSTONE_MAX_AGE_SECONDS,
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
  const feed = (source: PriceFeed, symbol: string, stable: boolean): Promise<IndependentFeed> =>
    orMissing(source, source === "Reflector" ? reflector(reader, symbol) : redstone(reader, symbol, stable));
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
        independent: await Promise.all(pool.secondOpinions.map((source) => feed(source, symbol, stable))),
      };
    }),
  );
}
