/**
 * Lends Circle testnet USDC to the pool new vaults go on, from one of the project's own testnet
 * accounts, so its vaults have USDC to borrow. Records the supply and the pool's totals after it in
 * `evidence/blend/supply-<account>-<time>.json`.
 *
 *   pnpm gate scripts/blend-supply.ts <the .env name of the account's key> <whole USDC>
 */
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { readPool } from "@veltrin/chains/blend";
import { BLEND_POOL, blendPool, STELLAR } from "@veltrin/chains/network";
import { arg, invoke, read, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { balanceOf } from "@veltrin/chains/vault";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import { record } from "./gates/lib/evidence.ts";

/** Blend's request type for lending an asset without posting it as collateral. */
const SUPPLY = 0;

const [keyName = "", whole = ""] = process.argv.slice(2);
assert(/^[A-Z_]+_SECRET$/.test(keyName), "name the account's key as .env does, for example STRANGER_SECRET");
assert(/^[0-9]+$/.test(whole) && BigInt(whole) > 0n, "give a whole number of USDC");
const amount = parseUnits(whole, 7);
const lender = Keypair.fromSecret(requireEnv(keyName));
const pool = blendPool(BLEND_POOL);
assert(pool !== undefined && !pool.retired, `${BLEND_POOL} isn't a listed pool that still lends`);

const usdc = () => balanceOf(lender, STELLAR.usdc, lender.publicKey());
const supplied = async () => {
  const positions = await read<{ supply: Record<string, bigint> }>(lender.publicKey(), { contract: BLEND_POOL, method: "get_positions", args: [arg.address(lender.publicKey())] });
  return positions.supply["0"] ?? 0n;
};
const totals = async () => {
  const reading = await readPool(lender.publicKey(), BLEND_POOL);
  const reserve = reading.pool.reserves.find(({ asset }) => asset === STELLAR.usdc);
  assert(reserve !== undefined, "the pool has no Circle USDC reserve");
  return { bSupply: reserve.data.b_supply, dSupply: reserve.data.d_supply };
};

const before = { usdc: await usdc(), shares: await supplied(), pool: await totals() };
assert(before.usdc >= amount, `${keyName} holds ${formatUnits(before.usdc, 7)} USDC, less than ${whole}`);
const who = arg.address(lender.publicKey());
const request = arg.struct({ address: arg.address(STELLAR.usdc), amount: arg.i128(amount), request_type: arg.u32(SUPPLY) });
const receipt = await invoke(lender, { contract: BLEND_POOL, method: "submit", args: [who, who, who, xdr.ScVal.scvVec([request])] });
assert(receipt.status === "SUCCESS", `supply ${receipt.hash} ended ${receipt.status}`);
const after = { usdc: await usdc(), shares: await supplied(), pool: await totals() };
assert(before.usdc - after.usdc === amount, "the lender's USDC didn't fall by the amount supplied");
assert(after.shares > before.shares, "the pool didn't credit the lender with supply shares");

await record(
  `supply-${lender.publicKey().slice(0, 8)}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "")}`,
  {
    meaning: `${lender.publicKey()}, one of Veltrin's own testnet accounts, lent ${whole} Circle testnet USDC to the Blend ${pool.version} ${pool.stack} pool new vaults use, so its vaults have USDC to borrow.`,
    pool: BLEND_POOL,
    lender: lender.publicKey(),
    amount: formatUnits(amount, 7),
    transaction: summarize(receipt),
    before: { usdc: formatUnits(before.usdc, 7), supplyShares: before.shares, pool: before.pool },
    after: { usdc: formatUnits(after.usdc, 7), supplyShares: after.shares, pool: after.pool },
    unit: "USDC in seven decimals, shares as the pool counts them",
  },
  "blend",
);
