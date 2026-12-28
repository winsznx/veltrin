/**
 * Proves, on testnet, that Veltrin's vault policy lets a scheduler key pay from a smart account's vault
 * with no signature from the account's owner, within the limits the owner set, and nothing more.
 *
 * A throwaway key deploys an OpenZeppelin smart account (stellar-accounts v0.8.0) whose one signer is
 * an Ed25519 owner key, standing in for a passkey. The owner key deploys the account's vault, which the
 * project's owner account funds with USDC cash. The owner key then adds one context rule, scoped to the
 * vault, whose one signer is a second Ed25519 key, the scheduler, with the vault policy installed on it:
 * one payment of up to 1 USDC to one Base Sepolia address, with a fee cap, at most once per period.
 *
 * The scheduler alone pays once. Each call the policy must refuse is then simulated with the signatures
 * it would carry, enforced as the network would enforce them, and the gate records the error codes the
 * policy or the account gave: over the cap, another recipient, another domain, a fee over the cap,
 * before the period has passed, and another vault function. Once the period has passed the scheduler
 * pays again. The owner key then removes the whole rule with `remove_context_rule`, and the scheduler's
 * next payment is refused by the account itself. Circle's forwarder mints both payments on Base, and the
 * gate reads every result back from the chains rather than trusting a simulation. Whatever cash is left
 * in the vault goes back to the project's owner account at the end, or as soon as a step fails, since
 * the run's keys are thrown away with it.
 *
 *   pnpm gate scripts/gates/vault-policy.ts
 */
import { randomBytes } from "node:crypto";
import { Address, BASE_FEE, Keypair, nativeToScVal, Operation, rpc, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { contractAddress, vaultOf } from "@veltrin/chains/addresses";
import { base, baseUsdcBalance } from "@veltrin/chains/base";
import { forwardFee, isAttested, RateLimited, waitForMessage } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_POLICY, VAULT_POLICY_WASM, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation } from "@veltrin/chains/owner";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { arg, buildWithAuth, contractWasm, invoke, read, server, signAndSubmit, submit, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { evmRecipient, payoutArg, toCctpUnits, toStellarUnits, vaultRead } from "@veltrin/chains/vault";
import { sendAs } from "./lib/code.ts";
import { record } from "./lib/evidence.ts";
import { authSigners, entryAddress, signAccountEntry, signerArg, type Ed25519Signer } from "./lib/smart-account.ts";
import { isTransient, retrying, routeThrough, steadyRelay, type NetworkEvent } from "./lib/steady.ts";

const FEE_KEY_XLM = "50";
/** One USDC in Stellar's seven decimals: each payment, and the schedule's cap. */
const PAYMENT = 1_0000000n;
/** The smallest step CCTP carries, in Stellar's seven decimals. The vault refuses an amount between steps. */
const CCTP_STEP = 10n;
/** Two payments and one more, so a call over the cap is still one the vault's cash could pay, and only the policy refuses it. */
const CASH = 3n * PAYMENT;
/** The least time between two payments. Short, so the run can show a payment let through once it passes. */
const PERIOD_SECONDS = 120;
/** Seconds past the period the gate waits, so its clock and the ledger's can't disagree about it. */
const CLOCK_MARGIN_SECONDS = 15;
const STANDARD_FINALITY = 2000;
const CIRCLE_TIMEOUT_MS = 15 * 60_000;
/** Ledgers each signature stays valid for, about five minutes. */
const SIGNATURE_LEDGERS = 60;
/** The account's own first rule, made by its constructor, which its owner signs under. */
const OWNER_RULE = 0;
/** The account's error for a rule id that names no rule, from stellar-accounts v0.8.0's smart account. */
const CONTEXT_RULE_NOT_FOUND = 3000;
/** The policy's errors, from `contracts/stellar/vault-policy/src/lib.rs`. */
const POLICY_ERROR = { WrongFunction: 4112, WrongRecipient: 4115, WrongDomain: 4116, AmountOverCap: 4118, FeeOverCap: 4120, PeriodNotElapsed: 4122 } as const;
/** Some other address on Base Sepolia, never the schedule's recipient. */
const STRANGER = "0x1111111111111111111111111111111111111111";
const FALLBACK_RPC = "https://rpc.ankr.com/stellar_testnet_soroban";

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const payee = privateKeyToAccount(keccak256(requireEnv("BASE_SECRET") as Hex)).address;
const feeKey = Keypair.random();
const accountOwner: Ed25519Signer = { verifier: ED25519_VERIFIER, key: Keypair.random() };
const scheduler: Ed25519Signer = { verifier: ED25519_VERIFIER, key: Keypair.random() };

const network: NetworkEvent[] = [];
const log = (event: Omit<NetworkEvent, "at">): void => {
  network.push({ at: new Date().toISOString(), ...event });
  console.error(`network ${event.kind}, ${event.call}: ${event.detail}`);
};
routeThrough(server, steadyRelay({ primary: STELLAR.rpcUrl, fallback: FALLBACK_RPC, passphrase: STELLAR.passphrase, log }));

const circleTransient = (error: unknown): boolean =>
  isTransient(error) || error instanceof RateLimited || (error instanceof Error && /^Iris answered 5\d\d/.test(error.message));
const patiently = <T>(call: string, ask: () => Promise<T>): Promise<T> => retrying(call, ask, circleTransient, { log });

const u64 = (value: number): xdr.ScVal => nativeToScVal(BigInt(value), { type: "u64" });
const callOf = (contract: string, method: string, args: xdr.ScVal[]): xdr.HostFunction =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args }));

function hostFunction({ body }: xdr.Operation): xdr.HostFunction {
  if (body.type !== "invokeHostFunction") throw new Error(`${body.type} is not a host function`);
  return body.invokeHostFunctionOp.hostFunction;
}

async function fundFeeKey(): Promise<string> {
  const source = await server.getAccount(owner.publicKey());
  const transaction = new TransactionBuilder(source, { fee: "1000", networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.createAccount({ destination: feeKey.publicKey(), startingBalance: FEE_KEY_XLM }))
    .setTimeout(60)
    .build();
  transaction.sign(owner);
  const receipt = await submit(transaction);
  assert(receipt.status === "SUCCESS", `funding the fee key failed in ${receipt.hash}`);
  return receipt.hash;
}

/** The auth entries `func` needs, recorded by simulating it from the fee key. */
async function authFor(func: xdr.HostFunction): Promise<xdr.SorobanAuthorizationEntry[]> {
  const source = await server.getAccount(feeKey.publicKey());
  const transaction = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(60)
    .build();
  const simulation = await server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulation)) throw new Error(`recording the auth of a call failed: ${simulation.error}`);
  return simulation.result?.auth ?? [];
}

type Signed = { sent: ReturnType<typeof summarize>; result: unknown } | { refused: string; codes: number[] };

/**
 * `func` with the smart account's auth signed by `signer` alone under the account's rule `ruleId`, and
 * the fee key paying. Simulated with exactly that auth enforced first: a call the account or its
 * policies refuse is never sent, and comes back with the refusal and its error codes.
 */
async function signedBy(wallet: string, signer: Ed25519Signer, ruleId: number, func: xdr.HostFunction): Promise<Signed> {
  const entries = await authFor(func);
  const strangers = entries.map(entryAddress).filter((address) => address !== wallet);
  assert(strangers.length === 0, `the call also needs authorization from ${strangers.join(", ")}`);
  const expiration = (await server.getLatestLedger()).sequence + SIGNATURE_LEDGERS;
  const built = await buildWithAuth(feeKey.publicKey(), func, entries.map((entry) => signAccountEntry(entry, signer, ruleId, expiration)));
  if ("refused" in built) return built;
  const receipt = await signAndSubmit(built.transaction, feeKey);
  assert(receipt.status === "SUCCESS", `${receipt.hash} ended ${receipt.status}`);
  return { sent: summarize(receipt), result: receipt.result };
}

function sent(outcome: Signed, label: string): { sent: ReturnType<typeof summarize>; result: unknown } {
  assert("sent" in outcome, `${label} was refused: ${"refused" in outcome ? outcome.refused.split("\n")[0] : ""}`);
  console.error(`${label}: ${outcome.sent.hash}`);
  return outcome;
}

function refusedWith(outcome: Signed, label: string, code: number): { codes: number[]; error: string } {
  assert("refused" in outcome, `${label} was let through in ${"sent" in outcome ? outcome.sent.hash : ""}`);
  assert(outcome.codes.includes(code), `${label} was refused with ${outcome.codes.join(", ") || "no contract error"}, expected ${code}: ${outcome.refused.split("\n")[0]}`);
  console.error(`${label}: refused with ${outcome.codes.join(", ")}`);
  return { codes: outcome.codes, error: outcome.refused.split("\n")[0]! };
}

async function send(asset: string, to: string, amount: bigint): Promise<string> {
  const receipt = await invoke(owner, { contract: asset, method: "transfer", args: [arg.address(owner.publicKey()), arg.address(to), arg.i128(amount)] });
  assert(receipt.status === "SUCCESS", `sending ${amount} of ${asset} to ${to} failed in ${receipt.hash}`);
  return receipt.hash;
}

interface ScheduleState {
  last_paid: bigint | null;
}

const scheduleOf = (wallet: string, ruleId: number): Promise<ScheduleState | null> =>
  read<ScheduleState | null>(owner.publicKey(), { contract: VAULT_POLICY, method: "schedule", args: [arg.address(wallet), arg.u32(ruleId)] });

/** Waits until a period has passed since the schedule's last payment, by the ledger's clock plus a margin. */
async function waitOutPeriod(wallet: string, ruleId: number): Promise<number> {
  const state = await scheduleOf(wallet, ruleId);
  assert(typeof state?.last_paid === "bigint", "the schedule records no payment");
  const due = Number(state.last_paid) + PERIOD_SECONDS + CLOCK_MARGIN_SECONDS;
  const waitMs = Math.max(0, due * 1000 - Date.now());
  console.error(`waiting ${Math.round(waitMs / 1000)} s for the period to pass`);
  await sleep(waitMs);
  return Number(state.last_paid);
}

/** Hands the vault's cash back to the project's owner account, signed by the owner key: out of the vault, then out of the account. */
async function returnCash(wallet: string, vault: string) {
  const cash = await vaultRead<bigint>(owner, vault, "cash");
  if (cash === 0n) return null;
  const withdrawn = sent(await signedBy(wallet, accountOwner, OWNER_RULE, callOf(vault, "withdraw_cash", [arg.i128(cash)])), "the owner key withdraws the vault's cash");
  const returned = sent(
    await signedBy(wallet, accountOwner, OWNER_RULE, callOf(STELLAR.usdc, "transfer", [arg.address(wallet), arg.address(owner.publicKey()), arg.i128(cash)])),
    "the owner key sends it back",
  );
  return { amount: cash, to: owner.publicKey(), withdrawn: withdrawn.sent, returned: returned.sent };
}

async function delivered(hash: string) {
  await patiently("Circle attestation", () => waitForMessage(STELLAR.domain, hash, CIRCLE_TIMEOUT_MS, isAttested));
  const message = await patiently("Circle delivery", () => waitForMessage(STELLAR.domain, hash, CIRCLE_TIMEOUT_MS, (found) => Boolean(found.forwardTxHash)));
  const mint = await base.waitForTransactionReceipt({ hash: message.forwardTxHash as Hex });
  assert(mint.status === "success", `the mint ${mint.transactionHash} failed`);
  return { hash: mint.transactionHash, block: mint.blockNumber, by: "Circle's forwarder" };
}

assert((await contractWasm(VAULT_POLICY)) === VAULT_POLICY_WASM, `${VAULT_POLICY} doesn't run the policy code this tree builds`);
const fundedFeeKey = await fundFeeKey();

const accountSalt = randomBytes(32);
const created = await sendAs(
  feeKey,
  Operation.createCustomContract({
    address: new Address(feeKey.publicKey()),
    wasmHash: Buffer.from(SMART_ACCOUNT_WASM, "hex"),
    salt: accountSalt,
    constructorArgs: [xdr.ScVal.scvVec([signerArg(accountOwner)]), xdr.ScVal.scvMap([])],
  }),
);
const wallet = contractAddress(feeKey.publicKey(), accountSalt);
assert((await contractWasm(wallet)) === SMART_ACCOUNT_WASM, `${wallet} doesn't run stellar-accounts v0.8.0`);
console.error(`smart account ${wallet} in ${created.hash}`);

const vault = vaultOf(wallet);
const deploy = sent(await signedBy(wallet, accountOwner, OWNER_RULE, hostFunction(deployVaultOperation(wallet))), "the owner key deploys the vault");
assert((await contractWasm(vault)) === VAULT_WASM, `${vault} doesn't run this tree's vault code`);
const config = await vaultRead<{ owner: string }>(owner, vault, "config");
assert(config.owner === wallet, `the vault's owner is ${config.owner}, not the smart account`);
const funded = await send(STELLAR.usdc, vault, CASH);

try {

  const quotedFee = await patiently("Circle forwarding fee", () => forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, STANDARD_FINALITY));
  const feeCap = toStellarUnits(2n * quotedFee);
  const notBefore = Math.floor(Date.now() / 1000) - 60;
  const limits = arg.struct({
    vault: arg.address(vault),
    recipient: arg.bytes(evmRecipient(payee)),
    domain: arg.u32(BASE_SEPOLIA.domain),
    max_amount: arg.i128(PAYMENT),
    max_fee: arg.i128(feeCap),
    period_seconds: u64(PERIOD_SECONDS),
    not_before: u64(notBefore),
    scheduler: signerArg(scheduler),
  });
  const added = sent(
    await signedBy(
      wallet,
      accountOwner,
      OWNER_RULE,
      callOf(wallet, "add_context_rule", [
        xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), arg.address(vault)]),
        xdr.ScVal.scvString("Pay Base Sepolia"),
        xdr.ScVal.scvVoid(),
        xdr.ScVal.scvVec([signerArg(scheduler)]),
        xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: arg.address(VAULT_POLICY), val: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("PayOut"), limits]) })]),
      ]),
    ),
    "the owner key adds the schedule's rule",
  );
  const ruleId = Number((added.result as { id: number }).id);
  assert((await scheduleOf(wallet, ruleId)) !== null, `the policy holds no schedule for rule ${ruleId}`);

  const payout = (changes: Partial<Parameters<typeof payoutArg>[0]> = {}): xdr.HostFunction =>
    callOf(vault, "pay_out", [payoutArg({ amount: PAYMENT, maxFee: feeCap, domain: BASE_SEPOLIA.domain, recipient: payee, forward: true, ...changes })]);
  const asScheduler = (func: xdr.HostFunction): Promise<Signed> => signedBy(wallet, scheduler, ruleId, func);
  const schedulerOnly = async (hash: string): Promise<void> => {
    const signers = await authSigners(hash, wallet);
    const key = Buffer.from(scheduler.key.rawPublicKey()).toString("hex");
    assert(
      signers.length === 1 && signers[0]!.verifier === ED25519_VERIFIER && signers[0]!.key === key,
      `${hash} was signed by ${JSON.stringify(signers)}, not the scheduler alone`,
    );
  };

  const heldBefore = await baseUsdcBalance(payee);
  const first = sent(await asScheduler(payout()), "the scheduler pays 1 USDC");
  await schedulerOnly(first.sent.hash);
  const cashAfterFirst = await vaultRead<bigint>(owner, vault, "cash");

  const refusals = {
    overCap: refusedWith(await asScheduler(payout({ amount: PAYMENT + CCTP_STEP })), "a payment over the cap", POLICY_ERROR.AmountOverCap),
    otherRecipient: refusedWith(await asScheduler(payout({ recipient: STRANGER })), "a payment to another address", POLICY_ERROR.WrongRecipient),
    otherDomain: refusedWith(await asScheduler(payout({ domain: EVM_CHAINS["arbitrum-sepolia"].domain })), "a payment to another chain", POLICY_ERROR.WrongDomain),
    feeOverCap: refusedWith(await asScheduler(payout({ maxFee: feeCap + CCTP_STEP })), "a fee limit over the cap", POLICY_ERROR.FeeOverCap),
    tooEarly: refusedWith(await asScheduler(payout()), "a second payment before the period", POLICY_ERROR.PeriodNotElapsed),
    otherFunction: refusedWith(await asScheduler(callOf(vault, "withdraw_cash", [arg.i128(PAYMENT)])), "withdrawing the vault's cash", POLICY_ERROR.WrongFunction),
  };

  const firstPaidAt = await waitOutPeriod(wallet, ruleId);
  const second = sent(await asScheduler(payout()), "the scheduler pays again once the period has passed");
  await schedulerOnly(second.sent.hash);
  const cashAfterSecond = await vaultRead<bigint>(owner, vault, "cash");

  const secondPaidAt = await waitOutPeriod(wallet, ruleId);
  const revoked = sent(await signedBy(wallet, accountOwner, OWNER_RULE, callOf(wallet, "remove_context_rule", [arg.u32(ruleId)])), "the owner key removes the rule");
  assert((await scheduleOf(wallet, ruleId)) === null, `the policy still holds the schedule of rule ${ruleId}`);
  const afterRevoke = refusedWith(await asScheduler(payout()), "a payment after the rule was removed", CONTEXT_RULE_NOT_FOUND);

  const mints = { first: await delivered(first.sent.hash), second: await delivered(second.sent.hash) };
  const received = (await baseUsdcBalance(payee)) - heldBefore;
  const leftover = await returnCash(wallet, vault);

  await record(
    `vault-policy-${VAULT_POLICY_WASM.slice(0, 12)}`,
    {
      meaning:
        "A smart account's scheduler key, with no signature from the account's owner key, paid from the account's vault twice through Veltrin's vault policy, a period apart. The policy refused a payment over the cap, to another address, to another chain, with a fee limit over the cap and before the period had passed, and refused another vault function. Once the owner key removed the schedule's whole rule, the account refused the scheduler's next payment. The owner key is an Ed25519 key standing in for a passkey. The policy is new Veltrin code and has not been audited.",
      policy: { address: VAULT_POLICY, wasm: VAULT_POLICY_WASM, audit: "New Veltrin code. It has not been audited." },
      fees: { payer: feeKey.publicKey(), funded: fundedFeeKey, note: "A throwaway key made for this run paid every fee. No relayer was used." },
      smartAccount: {
        address: wallet,
        wasm: SMART_ACCOUNT_WASM,
        deployed: summarize(created),
        ownerKey: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", verifier: ED25519_VERIFIER, publicKey: Buffer.from(accountOwner.key.rawPublicKey()).toString("hex") },
      },
      vault: { address: vault, owner: config.owner, deploy: deploy.sent, cash: { from: owner.publicKey(), amount: CASH, transfer: funded } },
      schedule: {
        rule: { id: ruleId, context: "CallContract on the vault", signers: "the scheduler key alone", added: added.sent, signedBy: "the owner key" },
        scheduler: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", publicKey: Buffer.from(scheduler.key.rawPublicKey()).toString("hex") },
        limits: {
          function: "pay_out",
          recipient: payee,
          domain: BASE_SEPOLIA.domain,
          maxAmount: PAYMENT,
          maxFee: feeCap,
          feeQuote: { cctpUnits: quotedFee, finality: STANDARD_FINALITY },
          periodSeconds: PERIOD_SECONDS,
          notBefore,
        },
      },
      payments: [
        { ...first.sent, paidAt: firstPaidAt, signedBy: "the scheduler key alone", amount: toCctpUnits(PAYMENT), cashAfter: cashAfterFirst, mint: mints.first },
        { ...second.sent, paidAt: secondPaidAt, signedBy: "the scheduler key alone", amount: toCctpUnits(PAYMENT), cashAfter: cashAfterSecond, mint: mints.second },
      ],
      receivedOnBase: received,
      refusals: {
        note: "Each was simulated with the signatures it would carry and the network's own auth enforcement, and never sent. The codes are every contract error in the simulation's diagnostics: the policy's, then the account's.",
        ...refusals,
      },
      revoke: {
        removed: revoked.sent,
        call: "remove_context_rule, which removes the rule and the policy's schedule with it. Veltrin never revokes a schedule with remove_policy, which would leave the scheduler a signer of a rule with no limits.",
        scheduleAfter: null,
        nextPayment: afterRevoke,
      },
      leftoverCash: leftover,
      network: { primary: STELLAR.rpcUrl, fallback: FALLBACK_RPC, events: network },
      unit: "USDC in Stellar's seven decimals, except payment amounts and the fee quote in CCTP's six",
    },
    "policy",
  );
} catch (error) {
  console.error(`the run failed, so the vault's cash goes back to ${owner.publicKey()}`);
  await returnCash(wallet, vault).then(
    (returned) => console.error(`returned: ${JSON.stringify(returned, (_, value: unknown) => (typeof value === "bigint" ? value.toString() : value))}`),
    (failed: unknown) => console.error(`returning the cash failed too: ${failed instanceof Error ? failed.message : String(failed)}`),
  );
  throw error;
}
