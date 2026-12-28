/**
 * Credit limit gate: the planner's borrow limit against the pool's own answer.
 * Simulates the vault borrowing just under and just over the limit. Nothing is sent.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { readPool, readPositions } from "@veltrin/chains/blend";
import { STELLAR } from "@veltrin/chains/network";
import { arg, read, simulate } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { POOL_MIN_HEALTH, accrueAll, maxBorrow } from "@veltrin/domain/blend";
import { formatUnits } from "@veltrin/domain/units";
import { record } from "./lib/evidence.ts";

/** 0.01 USDC: far wider than the rounding the model can differ from the pool by. */
const MARGIN = 100_000n;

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
const limit = maxBorrow(accrueAll(reading.pool, BigInt(reading.ledgerTime)), positions, STELLAR.usdc, POOL_MIN_HEALTH);
const under = await poolAnswer(limit - MARGIN);
const over = await poolAnswer(limit + MARGIN);
assert(under === "accepted", `the pool refused a borrow under the limit: ${under}`);
assert(over === "Error(Contract, #1205)", `the pool answered ${over} to a borrow over the limit`);

await record(
  "credit-limit",
  {
    unit: "USDC, seven decimals",
    ledgerTime: reading.ledgerTime,
    modelLimit: formatUnits(limit, 7),
    underLimit: { amount: formatUnits(limit - MARGIN, 7), pool: under },
    overLimit: { amount: formatUnits(limit + MARGIN, 7), pool: over, meaning: "InvalidHf: health would fall below 1.0000100" },
  },
  "payments",
);
