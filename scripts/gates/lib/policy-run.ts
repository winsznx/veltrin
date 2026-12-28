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
import { assert } from "@veltrin/chains/util";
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

export function feePayer(owner: Keypair): FeePayer {
  const key = Keypair.random();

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
    const simulation = await server.simulateTransaction(transaction);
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
