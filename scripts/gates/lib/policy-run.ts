/**
 * What the vault policy's gates share: a throwaway fee key that pays every fee, a smart account it
 * deploys, calls signed by one of the account's keys under one of its rules, and the policy's record
 * of a schedule. Each call is simulated with exactly the auth it carries first, so a call the account
 * or its policies refuse is never sent and comes back with its error codes.
 */
import { randomBytes } from "node:crypto";
import { Address, BASE_FEE, Keypair, nativeToScVal, Operation, rpc, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { contractAddress } from "@veltrin/chains/addresses";
import { SMART_ACCOUNT_WASM, STELLAR, VAULT_POLICY } from "@veltrin/chains/network";
import { arg, buildWithAuth, contractWasm, invoke, read, server, signAndSubmit, submit, summarize } from "@veltrin/chains/stellar";
import { assert, isAccountMissing, whilePreflightBusy } from "@veltrin/chains/util";
import { balanceOf, poolPosition, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { sendAs } from "./code.ts";
import { entryAddress, signAccountEntry, signerArg, type Ed25519Signer } from "./smart-account.ts";

/** Ledgers each signature stays valid for, about five minutes. */
const SIGNATURE_LEDGERS = 60;

export const u64 = (value: number): xdr.ScVal => nativeToScVal(BigInt(value), { type: "u64" });

export const callOf = (contract: string, method: string, args: xdr.ScVal[]): xdr.HostFunction =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args }));

export function hostFunction({ body }: xdr.Operation): xdr.HostFunction {
  if (body.type !== "invokeHostFunction") throw new Error(`${body.type} is not a host function`);
  return body.invokeHostFunctionOp.hostFunction;
}

export type Signed = { sent: ReturnType<typeof summarize>; result: unknown } | { refused: string; codes: number[] };

export function sent(outcome: Signed, label: string): { sent: ReturnType<typeof summarize>; result: unknown } {
  assert("sent" in outcome, `${label} was refused: ${"refused" in outcome ? outcome.refused.split("\n")[0] : ""}`);
  console.error(`${label}: ${outcome.sent.hash}`);
  return outcome;
}

export function refusedWith(outcome: Signed, label: string, code: number): { codes: number[]; error: string } {
  assert("refused" in outcome, `${label} was let through in ${"sent" in outcome ? outcome.sent.hash : ""}`);
  assert(outcome.codes.includes(code), `${label} was refused with ${outcome.codes.join(", ") || "no contract error"}, expected ${code}: ${outcome.refused.split("\n")[0]}`);
  console.error(`${label}: refused with ${outcome.codes.join(", ")}`);
  return { codes: outcome.codes, error: outcome.refused.split("\n")[0]! };
}

/** `owner` sends `amount` of `asset` to `to`. */
export async function send(owner: Keypair, asset: string, to: string, amount: bigint): Promise<string> {
  const receipt = await invoke(owner, { contract: asset, method: "transfer", args: [arg.address(owner.publicKey()), arg.address(to), arg.i128(amount)] });
  assert(receipt.status === "SUCCESS", `sending ${amount} of ${asset} to ${to} failed in ${receipt.hash}`);
  return receipt.hash;
}

/**
 * Runs `step` until it succeeds, at most `attempts` times, a few seconds apart. A run's keys are thrown
 * away with it, so a cleanup that gives up on one dropped RPC call strands what it was returning. Only
 * for steps that read the chain before they act, so running one again after a partial success is safe.
 */
export async function retried<T>(label: string, step: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.error(`${label} failed on attempt ${attempt}, trying again: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

export interface ScheduleState {
  last_paid: bigint | null;
}

export const scheduleOf = (reader: Keypair, wallet: string, ruleId: number): Promise<ScheduleState | null> =>
  read<ScheduleState | null>(reader.publicKey(), { contract: VAULT_POLICY, method: "schedule", args: [arg.address(wallet), arg.u32(ruleId)] });

export interface FeePayer {
  key: Keypair;
  /** Creates the fee key's account with `xlm` from `owner`, and returns the transaction's hash. */
  fund(xlm: string): Promise<string>;
  /** Deploys a smart account whose one signer is `accountOwner`, paid by the fee key. */
  deploySmartAccount(accountOwner: Ed25519Signer): Promise<{ wallet: string; created: Awaited<ReturnType<typeof sendAs>> }>;
  /** `func` with `wallet`'s auth signed by `signer` alone under the account's rule `ruleId`, sent only if the simulation lets it through. */
  signedBy(wallet: string, signer: Ed25519Signer, ruleId: number, func: xdr.HostFunction): Promise<Signed>;
  /** Merges the fee key back into `owner`, so what the run didn't spend isn't thrown away with the key. */
  merge(): Promise<string>;
}

/** `key` defaults to a fresh one. The sweep passes the key a run left behind. */
export function feePayer(owner: Keypair, key = Keypair.random()): FeePayer {

  async function fund(xlm: string): Promise<string> {
    const source = await server.getAccount(owner.publicKey());
    const transaction = new TransactionBuilder(source, { fee: "1000", networkPassphrase: STELLAR.passphrase })
      .addOperation(Operation.createAccount({ destination: key.publicKey(), startingBalance: xlm }))
      .setTimeout(60)
      .build();
    transaction.sign(owner);
    const receipt = await submit(transaction);
    assert(receipt.status === "SUCCESS", `funding the fee key failed in ${receipt.hash}`);
    return receipt.hash;
  }

  async function deploySmartAccount(accountOwner: Ed25519Signer) {
    const salt = randomBytes(32);
    const created = await sendAs(
      key,
      Operation.createCustomContract({
        address: new Address(key.publicKey()),
        wasmHash: Buffer.from(SMART_ACCOUNT_WASM, "hex"),
        salt,
        constructorArgs: [xdr.ScVal.scvVec([signerArg(accountOwner)]), xdr.ScVal.scvMap([])],
      }),
    );
    const wallet = contractAddress(key.publicKey(), salt);
    assert((await contractWasm(wallet)) === SMART_ACCOUNT_WASM, `${wallet} doesn't run stellar-accounts v0.8.0`);
    console.error(`smart account ${wallet} in ${created.hash}`);
    return { wallet, created };
  }

  /** The auth entries `func` needs, recorded by simulating it from the fee key. */
  async function authFor(func: xdr.HostFunction): Promise<xdr.SorobanAuthorizationEntry[]> {
    const source = await server.getAccount(key.publicKey());
    const transaction = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
      .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
      .setTimeout(60)
      .build();
    const simulation = await whilePreflightBusy(() => server.simulateTransaction(transaction));
    if (rpc.Api.isSimulationError(simulation)) throw new Error(`recording the auth of a call failed: ${simulation.error}`);
    return simulation.result?.auth ?? [];
  }

  async function signedBy(wallet: string, signer: Ed25519Signer, ruleId: number, func: xdr.HostFunction): Promise<Signed> {
    const entries = await authFor(func);
    const strangers = entries.map(entryAddress).filter((address) => address !== wallet);
    assert(strangers.length === 0, `the call also needs authorization from ${strangers.join(", ")}`);
    const expiration = (await server.getLatestLedger()).sequence + SIGNATURE_LEDGERS;
    const built = await buildWithAuth(key.publicKey(), func, entries.map((entry) => signAccountEntry(entry, signer, ruleId, expiration)));
    if ("refused" in built) return built;
    const receipt = await signAndSubmit(built.transaction, key);
    assert(receipt.status === "SUCCESS", `${receipt.hash} ended ${receipt.status}`);
    return { sent: summarize(receipt), result: receipt.result };
  }

  async function merge(): Promise<string> {
    const source = await server.getAccount(key.publicKey());
    const transaction = new TransactionBuilder(source, { fee: "1000", networkPassphrase: STELLAR.passphrase })
      .addOperation(Operation.accountMerge({ destination: owner.publicKey() }))
      .setTimeout(60)
      .build();
    transaction.sign(key);
    const receipt = await submit(transaction);
    assert(receipt.status === "SUCCESS", `merging the fee key back failed in ${receipt.hash}`);
    return receipt.hash;
  }

  return { key, fund, deploySmartAccount, signedBy, merge };
}

/** Whether `address` has an account, telling a missing account apart from any other failure to look. */
export async function accountExists(address: string): Promise<boolean> {
  try {
    await server.getAccount(address);
    return true;
  } catch (error) {
    if (isAccountMissing(error)) return false;
    throw error;
  }
}

/** Whether `contract` has been deployed. The RPC sometimes misses an entry it holds, so it says no only after three looks. */
export async function deployed(contract: string): Promise<boolean> {
  const instance = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  for (let look = 0; look < 3; look++) {
    if ((await server.getLedgerEntries(instance)).entries.length > 0) return true;
  }
  return false;
}

export interface VaultPosition {
  debt: bigint;
  cash: bigint;
  collateralShares: bigint;
  debtShares: bigint;
}

export async function vaultPosition(reader: Keypair, vault: string, pool: string): Promise<VaultPosition> {
  const [debt, cash, shares] = await Promise.all([vaultRead<bigint>(reader, vault, "debt"), vaultRead<bigint>(reader, vault, "cash"), poolPosition(reader, pool, vault)]);
  return { debt, cash, ...shares };
}

/** USDC beyond a vault's debt that a top-up adds, for the interest that accrues before the repayment lands. */
const INTEREST_ALLOWANCE = 1000n;

/**
 * Empties a run's vault and smart account back into `owner`, signed by `signer` under the account's
 * rule `ruleId` and paid by `payer`: the debt from the vault's cash, topped up by `owner` if the cash
 * is short, then all the collateral, the cash, and the account's XLM and USDC. Blend withdraws a whole
 * position when asked for more than it holds. It reads the chain before each step, so it can run again
 * after a partial success, and a vault that was never deployed only has the account emptied.
 */
export async function emptyHeld(owner: Keypair, payer: FeePayer, signer: Ed25519Signer, ruleId: number, held: { wallet: string; vault: string }) {
  const { wallet, vault } = held;
  const as = (func: xdr.HostFunction): Promise<Signed> => payer.signedBy(wallet, signer, ruleId, func);
  const steps: Record<string, ReturnType<typeof summarize> | string> = {};
  let vaultAfter: VaultPosition | null = null;
  if (await deployed(vault)) {
    const pool = await vaultPool(owner, vault);
    const start = await vaultPosition(owner, vault, pool);
    if (start.debt > 0n) {
      const shortfall = start.debt + INTEREST_ALLOWANCE - start.cash;
      if (shortfall > 0n) {
        const spare = await balanceOf(owner, STELLAR.usdc, owner.publicKey());
        assert(spare >= shortfall, `repaying ${vault}'s debt needs ${shortfall} more USDC, in Stellar's seven decimals, and ${owner.publicKey()} holds ${spare}`);
        steps.toppedUp = await send(owner, STELLAR.usdc, vault, shortfall);
      }
      const cash = await vaultRead<bigint>(owner, vault, "cash");
      steps.repaid = sent(await as(callOf(vault, "repay", [arg.i128(cash)])), "the run's signer repays the rest").sent;
    }
    const repaid = await vaultPosition(owner, vault, pool);
    assert(repaid.debtShares === 0n, `debt left after repaying: ${repaid.debtShares} shares`);
    if (repaid.collateralShares > 0n) {
      steps.collateral = sent(await as(callOf(vault, "withdraw", [arg.address(STELLAR.xlm), arg.i128(repaid.collateralShares * 2n)])), "the run's signer withdraws the XLM").sent;
    }
    const cash = await vaultRead<bigint>(owner, vault, "cash");
    if (cash > 0n) steps.cash = sent(await as(callOf(vault, "withdraw_cash", [arg.i128(cash)])), "the run's signer withdraws the cash").sent;
    vaultAfter = await vaultPosition(owner, vault, pool);
    assert(vaultAfter.debtShares === 0n && vaultAfter.collateralShares === 0n && vaultAfter.cash === 0n, `${vault} isn't empty`);
  }
  const returned = { xlm: await balanceOf(owner, STELLAR.xlm, wallet), usdc: await balanceOf(owner, STELLAR.usdc, wallet), to: owner.publicKey() };
  for (const [asset, amount, label] of [[STELLAR.xlm, returned.xlm, "xlmReturned"], [STELLAR.usdc, returned.usdc, "usdcReturned"]] as const) {
    if (amount === 0n) continue;
    steps[label] = sent(await as(callOf(asset, "transfer", [arg.address(wallet), arg.address(owner.publicKey()), arg.i128(amount)])), `the run's signer sends back ${label}`).sent;
  }
  return { returned, steps, vaultAfter };
}

/**
 * Empties what a recovery key can reach only through the account: the key, whose rule `recoveryRule`
 * covers calls to the account itself, adds itself a rule over every call, then empties the vault and
 * the account under that rule, as `emptyHeld` does. This is what account recovery is for.
 */
export async function recoverHeld(owner: Keypair, payer: FeePayer, recovery: Ed25519Signer, recoveryRule: number, held: { wallet: string; vault: string }) {
  const added = sent(
    await payer.signedBy(
      held.wallet,
      recovery,
      recoveryRule,
      callOf(held.wallet, "add_context_rule", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Default")]), xdr.ScVal.scvString("Sweep"), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([signerArg(recovery)]), xdr.ScVal.scvMap([])]),
    ),
    "the recovery key adds itself a rule over every call",
  );
  const rule = Number((added.result as { id: number }).id);
  return { rule: { id: rule, added: added.sent }, ...(await emptyHeld(owner, payer, recovery, rule, held)) };
}
