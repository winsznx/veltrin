/**
 * Credit limit gate: the planner's borrow limit against the pool's own answer.
 * Simulates the vault borrowing just under and just over the limit. Nothing is sent. The limit is
 * whichever of the pool's two binds first: health, or how much the pool has left to lend. The record
 * is `credit-limit.json` for the first and `credit-limit-utilization.json` for the second.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { readPool, readPositions } from "@veltrin/chains/blend";
import { STELLAR } from "@veltrin/chains/network";
import { arg, read, simulate } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { POOL_MIN_HEALTH, accrueAll, borrow, maxBorrow } from "@veltrin/domain/blend";
import { formatUnits } from "@veltrin/domain/units";
import { record } from "./lib/evidence.ts";

/** 0.01 USDC: far wider than the rounding the model can differ from the pool by. */
const MARGIN = 100_000n;
/** What the model says stops a borrow just over the limit, and how Blend refuses it. */
const BINDS = {
  health: { record: "credit-limit", error: "Error(Contract, #1205)", meaning: "InvalidHf: health would fall below 1.0000100" },
  utilization: { record: "credit-limit-utilization", error: "Error(Contract, #1207)", meaning: "InvalidUtilRate: the pool would lend past its maximum utilization" },
} as const;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET")).publicKey();
const vault = requireEnv("VAULT_ID");

async function poolAnswer(amount: bigint): Promise<string> {
  try {
    await simulate(owner, { contract: vault, method: "borrow", args: [arg.i128(amount)] });
    return "accepted";
  } catch (error) {
    return /Error\(Contract, #\d+\)/.exec((error as Error).message)?.[0] ?? (error as Error).message;
  }
}

const pool = (await read<{ pool: string }>(owner, { contract: vault, method: "config" })).pool;
const [reading, positions] = await Promise.all([readPool(owner, pool), readPositions(owner, pool, vault)]);
const accrued = accrueAll(reading.pool, BigInt(reading.ledgerTime));
const limit = maxBorrow(accrued, positions, STELLAR.usdc, POOL_MIN_HEALTH);
const binds = borrow(accrued, positions, STELLAR.usdc, limit + MARGIN).refusal === "the pool has too little left to lend" ? BINDS.utilization : BINDS.health;
const under = await poolAnswer(limit - MARGIN);
const over = await poolAnswer(limit + MARGIN);
assert(under === "accepted", `the pool refused a borrow under the limit: ${under}`);
assert(over === binds.error, `the pool answered ${over} to a borrow over the limit, where the model expects ${binds.error}`);

await record(
  binds.record,
  {
    unit: "USDC, seven decimals",
    vault,
    pool,
    binds: binds === BINDS.health ? "health" : "utilization",
    ledgerTime: reading.ledgerTime,
    modelLimit: formatUnits(limit, 7),
    underLimit: { amount: formatUnits(limit - MARGIN, 7), pool: under },
    overLimit: { amount: formatUnits(limit + MARGIN, 7), pool: over, meaning: binds.meaning },
  },
  "payments",
);
