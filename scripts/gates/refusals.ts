/**
 * Sends calls the live selling vault must refuse, each as a real testnet transaction, and records the contract error
 * simulation names and the result the ledger gave. Each failing call is sent with the resources of a rehearsal that
 * passes, since simulation will not prepare a call that fails.
 */
import { Keypair, type xdr } from "@stellar/stellar-sdk";
import { STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { arg, contractWasm, invokeUnchecked, server, simulate, type Call } from "@veltrin/chains/stellar";
import { payoutArg, saleArg, vaultRead } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const VAULT = "CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT";
const BASE_DOMAIN = 6;
const PAYEE = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const stranger = Keypair.fromSecret(requireEnv("PAYER_SECRET"));
assert((await contractWasm(VAULT)) === VAULT_WASM, "the vault does not run the code this tree builds");

interface Rule {
  repay_bps: number;
  reserve_bps: number;
  max_repay: bigint;
}
const rule = await vaultRead<Rule>(owner, VAULT, "rule");
const cash = await vaultRead<bigint>(owner, VAULT, "cash");
const reserve = await vaultRead<bigint>(owner, VAULT, "reserve");
assert(rule !== null && cash >= 500_000n && reserve >= 1n, "the vault needs a rule, 0.05 USDC of cash and some reserve");

const call = (method: string, ...args: xdr.ScVal[]): Call => ({ contract: VAULT, method, args });
const ruleArg = (repayBps: number, reserveBps: number) =>
  arg.struct({ repay_bps: arg.u32(repayBps), reserve_bps: arg.u32(reserveBps), max_repay: arg.i128(rule.max_repay) });
const payout = (amount: bigint) => payoutArg({ amount, maxFee: 0n, domain: BASE_DOMAIN, recipient: PAYEE, forward: false });

async function simulatedError(signer: Keypair, failing: Call): Promise<string> {
  try {
    await simulate(signer.publicKey(), failing);
  } catch (error) {
    return String(error).match(/Error\([^)]*\)/)?.[0] ?? "refused";
  }
  throw new Error(`${failing.method} must be refused in simulation`);
}

async function ledgerResult(hash: string): Promise<string> {
  const found = await server.getTransaction(hash);
  assert(found.status === "FAILED", `${hash} must fail`);
  const outcome = found.resultXdr.result;
  if (outcome.type !== "txFailed") return outcome.type;
  const operation = outcome.results[0];
  if (operation?.type !== "opInner") return operation?.type ?? "no operation";
  return operation.tr.type === "invokeHostFunction" ? operation.tr.invokeHostFunctionResult.type : operation.tr.type;
}

async function refuse(name: string, signer: Keypair, failing: Call, rehearsal: Call, expected: string) {
  const simulated = await simulatedError(signer, failing);
  assert(simulated === expected, `${name}: simulation said ${simulated}, expected ${expected}`);
  const receipt = await invokeUnchecked(signer, failing, rehearsal);
  const result = await ledgerResult(receipt.hash);
  console.log(`${name}: ${simulated}, ${receipt.hash} ${receipt.status} ${result}`);
  return { call: failing.method, signer: signer.publicKey(), simulated, hash: receipt.hash, status: receipt.status, ledger: receipt.ledger, result };
}

const contractError = (code: number) => `Error(Contract, #${code})`;
const before = { cash, reserve, rule };
const refusals = {
  InvalidAmount: await refuse("InvalidAmount", owner, call("withdraw_cash", arg.i128(0n)), call("withdraw_cash", arg.i128(1n)), contractError(1)),
  InvalidRule: await refuse("InvalidRule", owner, call("set_rule", ruleArg(9_000, 2_000)), call("set_rule", ruleArg(rule.repay_bps, rule.reserve_bps)), contractError(2)),
  InsufficientCash: await refuse("InsufficientCash", owner, call("withdraw_cash", arg.i128(cash + 1n)), call("withdraw_cash", arg.i128(1n)), contractError(6)),
  InsufficientReserve: await refuse("InsufficientReserve", owner, call("release_reserve", arg.i128(reserve + 1n)), call("release_reserve", arg.i128(1n)), contractError(7)),
  NotCctpPrecision: await refuse("NotCctpPrecision", owner, call("pay_out", payout(500_001n)), call("pay_out", payout(500_000n)), contractError(8)),
  InvalidSale: await refuse(
    "InvalidSale",
    owner,
    call("sell", saleArg({ asset: STELLAR.usdc, amount: 1_0000000n, minimum: 1n })),
    call("sell", saleArg({ asset: STELLAR.xlm, amount: 1_0000000n, minimum: 1n })),
    contractError(9),
  ),
};
const notTheOwner = await invokeUnchecked(stranger, call("withdraw_cash", arg.i128(1n)), call("withdraw_cash", arg.i128(1n)));
const strangerResult = await ledgerResult(notTheOwner.hash);

const after = {
  cash: await vaultRead<bigint>(owner, VAULT, "cash"),
  reserve: await vaultRead<bigint>(owner, VAULT, "reserve"),
  rule: await vaultRead<Rule>(owner, VAULT, "rule"),
};
assert(after.cash === before.cash && after.reserve === before.reserve, "a refused call changed the vault");
const sameRule = (a: Rule, b: Rule) => a.repay_bps === b.repay_bps && a.reserve_bps === b.reserve_bps && a.max_repay === b.max_repay;
assert(sameRule(after.rule, before.rule), "a refused call changed the rule");

await record(
  `vault-${VAULT_WASM.slice(0, 12)}`,
  {
    vault: VAULT,
    wasm: VAULT_WASM,
    meaning: "Each refusal was sent as a real transaction. `simulated` is the contract error simulation returned for the same call, and `result` is the ledger's result code.",
    refusals,
    notTheOwner: { call: "withdraw_cash", signer: stranger.publicKey(), hash: notTheOwner.hash, status: notTheOwner.status, ledger: notTheOwner.ledger, result: strangerResult },
    vaultBefore: before,
    vaultAfter: after,
  },
  "refusals",
);
