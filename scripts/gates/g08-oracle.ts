/**
 * G0.8: compares the collateral price of the pool new vaults go on with the feeds it doesn't read.
 * Reflector is read too: on the v2.1 pool it's the pool's own source, through Blend's aggregator.
 */
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { BLEND_POOL, blendPool, STELLAR } from "@veltrin/chains/network";
import { arg, read } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REDSTONE = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
const REDSTONE_DECIMALS = 8;
const BASIS_POINTS = 10_000;

const source = Keypair.fromSecret(requireEnv("OWNER_SECRET")).publicKey();
const asset = (variant: string, value: xdr.ScVal) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant), value]);

async function sep40(contract: string, key: xdr.ScVal) {
  const decimals = await read<number>(source, { contract, method: "decimals" });
  const { price, timestamp } = await read<{ price: bigint; timestamp: bigint }>(source, {
    contract,
    method: "lastprice",
    args: [key],
  });
  return { contract, price, decimals, timestamp: Number(timestamp) };
}

async function redstone(feed: string) {
  const [data] = await read<{ price: bigint; package_timestamp: bigint }[]>(source, {
    contract: REDSTONE,
    method: "read_price_data",
    args: [xdr.ScVal.scvVec([nativeToScVal(feed, { type: "string" })])],
  });
  assert(data !== undefined, "RedStone returned no price");
  return {
    contract: REDSTONE,
    price: data.price,
    decimals: REDSTONE_DECIMALS,
    timestamp: Math.floor(Number(data.package_timestamp) / 1000),
  };
}

const listed = blendPool(BLEND_POOL);
assert(listed !== undefined && !listed.retired, `${BLEND_POOL} isn't a listed pool that still lends`);
const { oracle } = await read<{ oracle: string }>(source, { contract: BLEND_POOL, method: "get_config" });
const pool = await sep40(oracle, asset("Stellar", arg.address(STELLAR.xlm)));
const independent = {
  reflector: await sep40(REFLECTOR, asset("Other", xdr.ScVal.scvSymbol("XLM"))),
  redstone: await redstone("XLM"),
};

const now = Math.floor(Date.now() / 1000);
const usd = (feed: { price: bigint; decimals: number }) => Number(feed.price) / 10 ** feed.decimals;
const describe = (feed: typeof pool) => ({
  ...feed,
  usd: usd(feed),
  ageSeconds: now - feed.timestamp,
  gapFromPoolBps: Math.round((usd(feed) / usd(pool) - 1) * BASIS_POINTS),
});

await record("G0.8", {
  asset: "XLM",
  blendPool: { address: BLEND_POOL, version: listed.version, oracle },
  secondOpinions: listed.secondOpinions,
  meaning: `Reflector and RedStone against the price the pool reads. The pool's oracle reads Reflector, so ${listed.secondOpinions.join(" and ")} is what credit compares with.`,
  pool: describe(pool),
  reflector: describe(independent.reflector),
  redstone: describe(independent.redstone),
});
