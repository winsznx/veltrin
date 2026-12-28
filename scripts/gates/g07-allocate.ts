/** G0.7: a stranger triggers the owner's rule on an invoice receipt and nothing else. */
import { Keypair } from "@stellar/stellar-sdk";
import { allocate, invoiceId, openCollection, poolRepayment } from "@veltrin/chains/collection";
import { STELLAR } from "@veltrin/chains/network";
import { arg, invoke, invokeUnchecked, simulate, summarize, type Call } from "@veltrin/chains/stellar";
import { balanceOf, poolPosition, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const PAYMENT = 5_0000000n;
const RULE = { repayBps: 5_000, reserveBps: 2_000, maxRepay: 50_0000000n };

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const payer = Keypair.fromSecret(requireEnv("STRANGER_SECRET"));
const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const vault = requireEnv("VAULT_ID");
const blendPool = await vaultPool(owner, vault);
const invoice = invoiceId(`g07-${Date.now()}`);

const setRule = await invoke(owner, {
  contract: vault,
  method: "set_rule",
  args: [
    arg.struct({
      repay_bps: arg.u32(RULE.repayBps),
      reserve_bps: arg.u32(RULE.reserveBps),
      max_repay: arg.i128(RULE.maxRepay),
    }),
  ],
});
assert(setRule.status === "SUCCESS", `${setRule.hash} failed`);

const collection = await openCollection(owner, vault, invoice);
const payment = await invoke(payer, {
  contract: STELLAR.usdc,
  method: "transfer",
  args: [arg.address(payer.publicKey()), arg.address(collection.address), arg.i128(PAYMENT)],
});

const state = async () => ({
  debtShares: (await poolPosition(owner, blendPool, vault)).debtShares,
  reserve: await vaultRead<bigint>(owner, vault, "reserve"),
  cash: await vaultRead<bigint>(owner, vault, "cash"),
  ownerUsdc: await balanceOf(owner, STELLAR.usdc, owner.publicKey()),
  collectionUsdc: await balanceOf(owner, STELLAR.usdc, collection.address),
});

const before = await state();
const { receipt, split } = await allocate(keeper, vault, invoice);
const after = await state();
const pool = poolRepayment(receipt, blendPool);

assert(split.repaid === (PAYMENT * BigInt(RULE.repayBps)) / 10_000n, "repaid differs from the rule");
assert(split.reserved === (PAYMENT * BigInt(RULE.reserveBps)) / 10_000n, "reserved differs from the rule");
assert(split.repaid + split.reserved + split.released === PAYMENT, "the split lost money");
assert(pool.amount === split.repaid, "the pool repaid a different amount");
assert(before.debtShares - after.debtShares === pool.sharesBurned, "the pool's record did not fall by the repayment");
assert(after.reserve - before.reserve === split.reserved, "the reserve is wrong");
assert(after.ownerUsdc - before.ownerUsdc === split.released, "the owner did not receive the rest");
assert(after.cash === before.cash, "allocation touched the vault's existing cash");
assert(after.collectionUsdc === 0n, "funds were left in the collection");

const refusal = async (call: Omit<Call, "contract">) => {
  try {
    await simulate(keeper.publicKey(), { contract: vault, ...call });
  } catch (error) {
    return String(error).match(/Error\([^)]*\)/)?.[0] ?? "refused";
  }
  throw new Error(`${call.method} must be refused`);
};
/** Sends the call for real under the keeper's signature and expects the ledger to reject it. */
const rejectedOnChain = async (call: Omit<Call, "contract">) => {
  const target = { contract: vault, ...call };
  const receipt = await invokeUnchecked(keeper, target, target);
  assert(receipt.status === "FAILED", `${call.method} must not succeed for the keeper`);
  return { hash: receipt.hash, status: receipt.status };
};

await record("G0.7", {
  vault,
  rule: RULE,
  caller: keeper.publicKey(),
  collection: collection.address,
  transactions: {
    setRule: summarize(setRule),
    openCollection: summarize(collection.receipt),
    payment: summarize(payment),
    allocate: summarize(receipt),
  },
  received: PAYMENT,
  split,
  poolRepayment: pool,
  states: { before, after },
  refusedForKeeper: {
    allocateAgain: await refusal({ method: "allocate", args: [arg.bytes(invoice)] }),
    borrow: await rejectedOnChain({ method: "borrow", args: [arg.i128(1_0000000n)] }),
    withdrawCash: await rejectedOnChain({ method: "withdraw_cash", args: [arg.i128(1n)] }),
    withdrawCollateral: await rejectedOnChain({
      method: "withdraw",
      args: [arg.address(STELLAR.xlm), arg.i128(1_0000000n)],
    }),
  },
});
