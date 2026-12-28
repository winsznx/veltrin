/** G0.2: the vault itself deposits, borrows and repays, and the pool names it as the owner. */
import { Keypair } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { arg, invoke, summarize } from "@veltrin/chains/stellar";
import { balanceOf, poolPosition, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const COLLATERAL = 2_000_0000000n;
const BORROW = 10_0000000n;
const REPAY = 4_0000000n;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const vault = requireEnv("VAULT_ID");
const pool = await vaultPool(owner, vault);

const before = await poolPosition(owner, pool, vault);
const deposit = await invoke(owner, {
  contract: vault,
  method: "deposit",
  args: [arg.address(STELLAR.xlm), arg.i128(COLLATERAL)],
});
const afterDeposit = await poolPosition(owner, pool, vault);
assert(afterDeposit.collateralShares > before.collateralShares, "pool did not credit the vault with collateral");

const borrow = await invoke(owner, { contract: vault, method: "borrow", args: [arg.i128(BORROW)] });
const afterBorrow = await poolPosition(owner, pool, vault);
const cashAfterBorrow = await balanceOf(owner, STELLAR.usdc, vault);
assert(afterBorrow.debtShares > before.debtShares, "pool did not record the vault's debt");

const repay = await invoke(owner, { contract: vault, method: "repay", args: [arg.i128(REPAY)] });
const afterRepay = await poolPosition(owner, pool, vault);
assert(afterRepay.debtShares < afterBorrow.debtShares, "pool did not reduce the vault's debt");

const ownerPosition = await poolPosition(owner, pool, owner.publicKey());
assert(ownerPosition.debtShares === 0n, "the owner account must not carry the debt");

await record("G0.2", {
  pool,
  vault,
  owner: owner.publicKey(),
  amounts: { collateralXlm: COLLATERAL, borrowUsdc: BORROW, repayUsdc: REPAY },
  transactions: { deposit: summarize(deposit), borrow: summarize(borrow), repay: summarize(repay) },
  poolRecord: { before, afterDeposit, afterBorrow, afterRepay, ownerPosition },
  vaultUsdcAfterBorrow: cashAfterBorrow,
  vaultDebt: await vaultRead<bigint>(owner, vault, "debt"),
});
