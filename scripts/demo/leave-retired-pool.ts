/**
 * Empties a vault whose Blend pool is retired, the way any owner of one can: releases its reserve,
 * repays its whole debt from its own cash, withdraws all its collateral and sends what cash is left to
 * the owner. Each step is an owner call the retired pool still serves. Records every transaction in
 * `evidence/demo/leave-retired-pool-<vault>.json`.
 *
 *   pnpm gate scripts/demo/leave-retired-pool.ts <vault> [--landed <hash>,<hash>]
 *
 * A run cut short leaves its steps on chain. Rerun it with `--landed` naming the transactions that run
 * sent, and each is read back, checked as an owner call on this vault that succeeded, and recorded first.
 */
import { Address, Keypair, Transaction } from "@stellar/stellar-sdk";
import { readPool, readPositions } from "@veltrin/chains/blend";
import { blendPool, STELLAR } from "@veltrin/chains/network";
import { ownerCall, type OwnerAction } from "@veltrin/chains/owner";
import { invoke, server, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { balanceOf, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { accrueAll, debtIn } from "@veltrin/domain/blend";
import { formatUnits } from "@veltrin/domain/units";
import { record } from "../gates/lib/evidence.ts";

const vault = process.argv[2] ?? "";
assert(/^C[A-Z2-7]{55}$/.test(vault), "pass the vault's contract address");

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const config = await vaultRead<{ owner: string; pool: string }>(owner, vault, "config");
assert(config.owner === owner.publicKey(), `${vault} belongs to ${config.owner}, not this owner`);
const pool = blendPool(await vaultPool(owner, vault));
assert(pool?.retired === true, `${vault}'s pool ${config.pool} isn't a retired pool`);

const stellar = (units: bigint) => formatUnits(units, 7);
const snapshot = async () => {
  const [reading, positions, cash, reserve, ownerXlm, ownerUsdc] = await Promise.all([
    readPool(owner.publicKey(), config.pool),
    readPositions(owner.publicKey(), config.pool, vault),
    vaultRead<bigint>(owner, vault, "cash"),
    vaultRead<bigint>(owner, vault, "reserve"),
    balanceOf(owner, STELLAR.xlm, owner.publicKey()),
    balanceOf(owner, STELLAR.usdc, owner.publicKey()),
  ]);
  const debt = debtIn(accrueAll(reading.pool, BigInt(reading.ledgerTime)), positions, STELLAR.usdc);
  const collateralShares = Object.values(positions.collateral).reduce((total, shares) => total + shares, 0n);
  return { cash, reserve, debt, collateralShares, owner: { xlm: ownerXlm, usdc: ownerUsdc } };
};
const show = (state: Awaited<ReturnType<typeof snapshot>>) => ({
  cash: stellar(state.cash),
  reserve: stellar(state.reserve),
  debt: stellar(state.debt),
  collateralShares: state.collateralShares,
  owner: { xlm: stellar(state.owner.xlm), usdc: stellar(state.owner.usdc) },
});

const steps: Record<string, unknown>[] = [];

/** A transaction an earlier, interrupted run sent: the owner's call on this vault, read back from the ledger. */
async function landedStep(hash: string): Promise<Record<string, unknown>> {
  const found = await server.getTransaction(hash);
  assert(found.status === "SUCCESS", `${hash} is ${found.status}, not a landed step`);
  const sent = new Transaction(found.envelopeXdr, STELLAR.passphrase);
  assert(sent.source === owner.publicKey(), `${hash} wasn't sent by the owner`);
  const [operation] = sent.operations;
  const func = operation?.type === "invokeHostFunction" ? operation.func : undefined;
  assert(func?.type === "hostFunctionTypeInvokeContract", `${hash} calls no contract`);
  assert(Address.fromScAddress(func.invokeContract.contractAddress).toString() === vault, `${hash} calls another contract than ${vault}`);
  return { action: func.invokeContract.functionName.toString(), hash, status: found.status, ledger: found.ledger, feeStroops: found.resultXdr.feeCharged, earlierRun: true };
}

const landedAt = process.argv.indexOf("--landed");
for (const hash of landedAt === -1 ? [] : (process.argv[landedAt + 1] ?? "").split(",").filter(Boolean)) steps.push(await landedStep(hash));
async function send(action: OwnerAction): Promise<void> {
  const receipt = await invoke(owner, ownerCall(owner.publicKey(), vault, action));
  assert(receipt.status === "SUCCESS", `${action.kind} ${receipt.hash} ended ${receipt.status}`);
  steps.push({ action: action.kind, ...("amount" in action ? { amount: stellar(action.amount) } : {}), ...summarize(receipt) });
}

const before = await snapshot();
if (before.reserve > 0n) await send({ kind: "release_reserve", amount: before.reserve });
const cash = before.cash + before.reserve;
assert(cash >= before.debt, `the vault's cash ${stellar(cash)} can't repay its debt ${stellar(before.debt)}`);
// The vault repays the smaller of this and its debt, read as the transaction runs, so interest
// accrued since the snapshot is covered too.
if (before.debt > 0n) await send({ kind: "repay", amount: cash });
const repaid = await snapshot();
assert(repaid.debt === 0n, `debt left after repaying: ${stellar(repaid.debt)}`);
// Blend withdraws the whole position when asked for more than it holds, so asking for twice the
// shares' face value takes all of it whatever the exchange rate.
if (repaid.collateralShares > 0n) await send({ kind: "withdraw", asset: STELLAR.xlm, amount: repaid.collateralShares * 2n });
const withdrawn = await snapshot();
assert(withdrawn.collateralShares === 0n, `collateral left in the pool: ${withdrawn.collateralShares} shares`);
if (withdrawn.cash > 0n) await send({ kind: "withdraw_cash", amount: withdrawn.cash });
const after = await snapshot();
assert(after.cash === 0n && after.reserve === 0n && after.debt === 0n, "the vault isn't empty");

await record(
  `leave-retired-pool-${vault.slice(0, 8)}`,
  {
    meaning: `The vault ${vault} on the retired Blend ${pool.version} pool ${config.pool} repaid all its debt, withdrew all its collateral and sent its cash to its owner, which a retired pool still allows. The owner's funds then go to a vault on the pool new vaults use.`,
    vault,
    pool: { address: config.pool, version: pool.version, retired: pool.retired },
    before: show(before),
    steps,
    after: show(after),
    unit: "USDC and XLM in seven decimals, shares as the pool counts them",
  },
  "demo",
);
