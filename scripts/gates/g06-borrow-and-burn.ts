/** G0.6: borrow, approve and burn in one invocation, and prove a failed burn leaves no debt. */
import { Keypair } from "@stellar/stellar-sdk";
import { privateKeyToAccount } from "viem/accounts";
import { forwardFee } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { arg, invoke, invokeUnchecked, summarize, type Call } from "@veltrin/chains/stellar";
import { balanceOf, payoutArg, poolPosition, toStellarUnits, vaultPool } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const AMOUNT = 2_0000000n;
const STANDARD_FINALITY = 2000;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const vault = requireEnv("VAULT_ID");
const pool = await vaultPool(owner, vault);
const recipient = privateKeyToAccount(requireEnv("BASE_SECRET") as `0x${string}`).address;
const quoted = toStellarUnits(await forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, STANDARD_FINALITY));

const borrowAndPay = (maxFee: bigint): Call => ({
  contract: vault,
  method: "borrow_and_pay_out",
  args: [arg.i128(AMOUNT), payoutArg({ amount: AMOUNT, maxFee, domain: BASE_SEPOLIA.domain, recipient, forward: true })],
});
const state = async () => ({
  debtShares: (await poolPosition(owner, pool, vault)).debtShares,
  vaultUsdc: await balanceOf(owner, STELLAR.usdc, vault),
});

const before = await state();

// Circle's contract rejects a fee that is not below the amount, after the borrow has already run.
const failed = await invokeUnchecked(owner, borrowAndPay(AMOUNT), borrowAndPay(quoted));
assert(failed.status === "FAILED", `expected ${failed.hash} to fail`);
const afterFailure = await state();
assert(afterFailure.debtShares === before.debtShares, "a failed burn left debt behind");
assert(afterFailure.vaultUsdc === before.vaultUsdc, "a failed burn left borrowed cash behind");

const succeeded = await invoke(owner, borrowAndPay(quoted));
assert(succeeded.status === "SUCCESS", `${succeeded.hash} failed`);
const afterSuccess = await state();
assert(afterSuccess.debtShares > before.debtShares, "the borrow is missing from the pool");
assert(afterSuccess.vaultUsdc === before.vaultUsdc, "the burn did not spend exactly what was borrowed");

await record("G0.6", {
  vault,
  amountUsdc: AMOUNT,
  failed: summarize(failed),
  succeeded: summarize(succeeded),
  states: { before, afterFailure, afterSuccess },
});
