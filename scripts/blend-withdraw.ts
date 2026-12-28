/**
 * Takes back everything one of the project's own testnet accounts lent a retired Blend pool, so its
 * USDC can be lent to the pool new vaults use. Records the withdrawal and the pool's totals after it
 * in `evidence/blend/withdraw-<account>-<time>.json`.
 *
 *   pnpm gate scripts/blend-withdraw.ts <the .env name of the account's key> <the retired pool>
 */
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { readPool } from "@veltrin/chains/blend";
import { blendPool, STELLAR } from "@veltrin/chains/network";
import { arg, invoke, read, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { balanceOf } from "@veltrin/chains/vault";
import { formatUnits } from "@veltrin/domain/units";
import { record } from "./gates/lib/evidence.ts";

/** Blend's request type for taking back an asset lent without posting it as collateral. */
const WITHDRAW = 1;

const [keyName = "", poolAddress = ""] = process.argv.slice(2);
assert(/^[A-Z_]+_SECRET$/.test(keyName), "name the account's key as .env does, for example STRANGER_SECRET");
const pool = blendPool(poolAddress);
assert(pool !== undefined && pool.retired, `${poolAddress} isn't a listed pool that's retired`);
const lender = Keypair.fromSecret(requireEnv(keyName));

const usdc = () => balanceOf(lender, STELLAR.usdc, lender.publicKey());
const supplied = async () => {
  const positions = await read<{ supply: Record<string, bigint> }>(lender.publicKey(), { contract: poolAddress, method: "get_positions", args: [arg.address(lender.publicKey())] });
  return positions.supply["0"] ?? 0n;
};
const totals = async () => {
  const reading = await readPool(lender.publicKey(), poolAddress);
  const reserve = reading.pool.reserves.find(({ asset }) => asset === STELLAR.usdc);
  assert(reserve !== undefined, "the pool has no Circle USDC reserve");
  return { bSupply: reserve.data.b_supply, dSupply: reserve.data.d_supply };
};

const before = { usdc: await usdc(), shares: await supplied(), pool: await totals() };
assert(before.shares > 0n, `${keyName} has lent nothing to ${poolAddress}`);
const who = arg.address(lender.publicKey());
// Blend withdraws the whole position when asked for more than it holds, and a share is worth at least
// one unit, so twice the shares takes all of it whatever the exchange rate.
const request = arg.struct({ address: arg.address(STELLAR.usdc), amount: arg.i128(before.shares * 2n), request_type: arg.u32(WITHDRAW) });
const receipt = await invoke(lender, { contract: poolAddress, method: "submit", args: [who, who, who, xdr.ScVal.scvVec([request])] });
assert(receipt.status === "SUCCESS", `withdrawal ${receipt.hash} ended ${receipt.status}`);
const after = { usdc: await usdc(), shares: await supplied(), pool: await totals() };
assert(after.shares === 0n, `${after.shares} supply shares are left in the pool`);
assert(after.usdc > before.usdc, "the lender's USDC didn't rise");

await record(
  `withdraw-${lender.publicKey().slice(0, 8)}-${new Date().toISOString().slice(0, 16).replace(/[-:]/g, "")}`,
  {
    meaning: `${lender.publicKey()}, one of Veltrin's own testnet accounts, took back all the Circle testnet USDC it lent the retired Blend ${pool.version} ${pool.stack} pool, so it can be lent to the pool new vaults use.`,
    pool: poolAddress,
    lender: lender.publicKey(),
    withdrawn: formatUnits(after.usdc - before.usdc, 7),
    transaction: summarize(receipt),
    before: { usdc: formatUnits(before.usdc, 7), supplyShares: before.shares, pool: before.pool },
    after: { usdc: formatUnits(after.usdc, 7), supplyShares: after.shares, pool: after.pool },
    unit: "USDC in seven decimals, shares as the pool counts them",
  },
  "blend",
);
