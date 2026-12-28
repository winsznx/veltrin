/**
 * Proves, on testnet, that Veltrin's vault policy lets a scheduler key repay a smart account's vault's
 * debt from the vault's own cash, with no signature from the account's owner, up to a cap per period,
 * and nothing more. This is the scoped signer automatic repayment would run under.
 *
 * A throwaway key deploys an OpenZeppelin smart account (stellar-accounts v0.8.0) whose one signer is
 * an Ed25519 owner key, standing in for a passkey. The owner key deploys the account's vault, pledges
 * XLM the project's owner account sent the account, and borrows USDC, which the vault keeps as cash.
 * The owner key then adds one context rule, scoped to the vault, whose one signer is a second Ed25519
 * key, the scheduler, with the vault policy's `Repay` schedule installed on it: up to a cap per call,
 * at most once per period. The period stands in for the day a real schedule would use.
 *
 * The scheduler alone repays once, and the pool's own record shows the debt going down. Each call the
 * policy must refuse is then simulated with the signatures it would carry, enforced as the network
 * would enforce them: a repayment over the cap, another vault function, and a second repayment before
 * the period has passed. The owner key then removes the whole rule with `remove_context_rule`, and the
 * scheduler's next repayment is refused by the account itself. At the end, or as soon as a step fails,
 * the owner key repays the rest, withdraws the XLM and the cash, and sends both back to the project's
 * owner account, and the fee key merges back into it, since the run's keys are thrown away with it.
 *
 *   pnpm gate scripts/gates/vault-policy-repay.ts
 */
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { vaultOf } from "@veltrin/chains/addresses";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_POLICY, VAULT_POLICY_WASM, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation } from "@veltrin/chains/owner";
import { arg, contractWasm, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { balanceOf, poolPosition, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { record } from "./lib/evidence.ts";
import { keepRunKeys } from "./lib/run-keys.ts";
import { callOf, feePayer, hostFunction, refusedWith, retried, scheduleOf, send, sent, u64, type Signed } from "./lib/policy-run.ts";
import { authSigners, signerArg, type Ed25519Signer } from "./lib/smart-account.ts";

const FEE_KEY_XLM = "20";
/** XLM the account pledges, in Stellar's seven decimals: enough collateral for the borrow at testnet prices. */
const COLLATERAL = 30_0000000n;
/** USDC the vault borrows, which it keeps as cash until it repays. */
const BORROW = 1_0000000n;
/** The most one scheduled repayment may ask for. */
const REPAY_CAP = 3000000n;
/** Cash beyond the borrow, so the owner key can repay the interest too when the run unwinds. */
const INTEREST_MARGIN = 1000000n;
/** The least time between two repayments. Short, so a run fits in minutes. A real schedule would use a day. */
const PERIOD_SECONDS = 120;
/** The account's own first rule, made by its constructor, which its owner signs under. */
const OWNER_RULE = 0;
/** The account's error for a rule id that names no rule, from stellar-accounts v0.8.0's smart account. */
const CONTEXT_RULE_NOT_FOUND = 3000;
/** The policy's errors, from `contracts/stellar/vault-policy/src/lib.rs`. */
const POLICY_ERROR = { WrongFunction: 4112, AmountOverCap: 4118, PeriodNotElapsed: 4122 } as const;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const fees = feePayer(owner);
const { key: feeKey, signedBy } = fees;
const accountOwner: Ed25519Signer = { verifier: ED25519_VERIFIER, key: Keypair.random() };
const scheduler: Ed25519Signer = { verifier: ED25519_VERIFIER, key: Keypair.random() };
const runKeys = keepRunKeys("scripts/gates/vault-policy-repay.ts", owner.publicKey(), feeKey, { accountOwner: accountOwner.key, scheduler: scheduler.key });

const asOwner = (wallet: string, func: xdr.HostFunction): Promise<Signed> => signedBy(wallet, accountOwner, OWNER_RULE, func);

async function position(vault: string, pool: string) {
  const [debt, cash, shares] = await Promise.all([vaultRead<bigint>(owner, vault, "debt"), vaultRead<bigint>(owner, vault, "cash"), poolPosition(owner, pool, vault)]);
  return { debt, cash, ...shares };
}

/**
 * Empties the vault and the account back into the project's owner account, signed by the owner key:
 * the rest of the debt from the vault's cash, all the collateral, the cash, then the account's XLM
 * and USDC. Blend withdraws a whole position when asked for more than it holds.
 */
async function unwind(wallet: string, vault: string, pool: string) {
  const steps: Record<string, ReturnType<typeof summarize>> = {};
  const start = await position(vault, pool);
  if (start.debt > 0n) steps.repaid = sent(await asOwner(wallet, callOf(vault, "repay", [arg.i128(start.cash)])), "the owner key repays the rest").sent;
  const repaid = await position(vault, pool);
  assert(repaid.debtShares === 0n, `debt left after repaying: ${repaid.debtShares} shares`);
  if (repaid.collateralShares > 0n) {
    steps.collateral = sent(await asOwner(wallet, callOf(vault, "withdraw", [arg.address(STELLAR.xlm), arg.i128(repaid.collateralShares * 2n)])), "the owner key withdraws the XLM").sent;
  }
  const cash = await vaultRead<bigint>(owner, vault, "cash");
  if (cash > 0n) steps.cash = sent(await asOwner(wallet, callOf(vault, "withdraw_cash", [arg.i128(cash)])), "the owner key withdraws the cash").sent;
  const held = { xlm: await balanceOf(owner, STELLAR.xlm, wallet), usdc: await balanceOf(owner, STELLAR.usdc, wallet) };
  for (const [asset, amount] of [[STELLAR.xlm, held.xlm], [STELLAR.usdc, held.usdc]] as const) {
    if (amount === 0n) continue;
    const label = asset === STELLAR.xlm ? "xlmReturned" : "usdcReturned";
    steps[label] = sent(await asOwner(wallet, callOf(asset, "transfer", [arg.address(wallet), arg.address(owner.publicKey()), arg.i128(amount)])), `the owner key sends back ${label}`).sent;
  }
  const end = await position(vault, pool);
  assert(end.debtShares === 0n && end.collateralShares === 0n && end.cash === 0n, "the vault isn't empty");
  return { returned: { ...held, to: owner.publicKey() }, steps, vaultAfter: end };
}

assert((await contractWasm(VAULT_POLICY)) === VAULT_POLICY_WASM, `${VAULT_POLICY} doesn't run the policy code this tree builds`);
const fundedFeeKey = await fees.fund(FEE_KEY_XLM);
/** Set once the vault exists, so a failure from then on empties it as well as merging the fee key back. */
let funds: { wallet: string; vault: string; pool: string } | undefined;

try {
  const { wallet, created } = await fees.deploySmartAccount(accountOwner);
  const vault = vaultOf(wallet);
  runKeys.holds({ wallet, vault, signer: "accountOwner", rule: OWNER_RULE });
  const deploy = sent(await asOwner(wallet, hostFunction(deployVaultOperation(wallet))), "the owner key deploys the vault");
  assert((await contractWasm(vault)) === VAULT_WASM, `${vault} doesn't run this tree's vault code`);
  const config = await vaultRead<{ owner: string }>(owner, vault, "config");
  assert(config.owner === wallet, `the vault's owner is ${config.owner}, not the smart account`);
  const pool = await vaultPool(owner, vault);
  funds = { wallet, vault, pool };
  const xlmSent = await send(owner, STELLAR.xlm, wallet, COLLATERAL);
  const marginSent = await send(owner, STELLAR.usdc, vault, INTEREST_MARGIN);

  const deposited = sent(await asOwner(wallet, callOf(vault, "deposit", [arg.address(STELLAR.xlm), arg.i128(COLLATERAL)])), "the owner key pledges the XLM");
  const borrowed = sent(await asOwner(wallet, callOf(vault, "borrow", [arg.i128(BORROW)])), "the owner key borrows");
  const beforeRepay = await position(vault, pool);

  const notBefore = Math.floor(Date.now() / 1000) - 60;
  const limits = arg.struct({
    vault: arg.address(vault),
    max_amount: arg.i128(REPAY_CAP),
    period_seconds: u64(PERIOD_SECONDS),
    not_before: u64(notBefore),
    scheduler: signerArg(scheduler),
  });
  const added = sent(
    await asOwner(
      wallet,
      callOf(wallet, "add_context_rule", [
        xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), arg.address(vault)]),
        xdr.ScVal.scvString("Repay from cash"),
        xdr.ScVal.scvVoid(),
        xdr.ScVal.scvVec([signerArg(scheduler)]),
        xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: arg.address(VAULT_POLICY), val: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Repay"), limits]) })]),
      ]),
    ),
    "the owner key adds the repayment rule",
  );
  const ruleId = Number((added.result as { id: number }).id);
  assert((await scheduleOf(owner, wallet, ruleId)) !== null, `the policy holds no schedule for rule ${ruleId}`);

  const repay = (amount: bigint): xdr.HostFunction => callOf(vault, "repay", [arg.i128(amount)]);
  const asScheduler = (func: xdr.HostFunction): Promise<Signed> => signedBy(wallet, scheduler, ruleId, func);

  const repaid = sent(await asScheduler(repay(REPAY_CAP)), "the scheduler repays up to the cap");
  const signers = await authSigners(repaid.sent.hash, wallet);
  const schedulerKey = Buffer.from(scheduler.key.rawPublicKey()).toString("hex");
  assert(
    signers.length === 1 && signers[0]!.verifier === ED25519_VERIFIER && signers[0]!.key === schedulerKey,
    `${repaid.sent.hash} was signed by ${JSON.stringify(signers)}, not the scheduler alone`,
  );
  const afterRepay = await position(vault, pool);
  assert(afterRepay.debtShares < beforeRepay.debtShares, `the pool's debt shares didn't go down: ${beforeRepay.debtShares} to ${afterRepay.debtShares}`);
  assert(beforeRepay.cash - afterRepay.cash === REPAY_CAP, `the repayment took ${beforeRepay.cash - afterRepay.cash} of cash, not ${REPAY_CAP}`);
  const paidAt = (await scheduleOf(owner, wallet, ruleId))?.last_paid;

  const refusals = {
    overCap: refusedWith(await asScheduler(repay(REPAY_CAP + 1n)), "a repayment over the cap", POLICY_ERROR.AmountOverCap),
    otherFunction: refusedWith(await asScheduler(callOf(vault, "withdraw_cash", [arg.i128(INTEREST_MARGIN)])), "withdrawing the vault's cash", POLICY_ERROR.WrongFunction),
    tooEarly: refusedWith(await asScheduler(repay(REPAY_CAP)), "a second repayment before the period", POLICY_ERROR.PeriodNotElapsed),
  };

  const revoked = sent(await asOwner(wallet, callOf(wallet, "remove_context_rule", [arg.u32(ruleId)])), "the owner key removes the rule");
  assert((await scheduleOf(owner, wallet, ruleId)) === null, `the policy still holds the schedule of rule ${ruleId}`);
  const afterRevoke = refusedWith(await asScheduler(repay(REPAY_CAP)), "a repayment after the rule was removed", CONTEXT_RULE_NOT_FOUND);

  const unwound = await unwind(wallet, vault, pool);
  const merged = await fees.merge();

  await record(
    `vault-policy-repay-${VAULT_POLICY_WASM.slice(0, 12)}`,
    {
      meaning:
        "A smart account's scheduler key, with no signature from the account's owner key, repaid the account's vault's debt from the vault's cash through Veltrin's vault policy, up to the schedule's cap. The policy refused a repayment over the cap, another vault function, and a second repayment before the period had passed. Once the owner key removed the schedule's whole rule, the account refused the scheduler's next repayment. The owner key is an Ed25519 key standing in for a passkey, and the two-minute period stands in for a day. The policy is new Veltrin code and has not been audited.",
      policy: { address: VAULT_POLICY, wasm: VAULT_POLICY_WASM, audit: "New Veltrin code. It has not been audited." },
      fees: { payer: feeKey.publicKey(), funded: fundedFeeKey, mergedBack: merged, note: "A throwaway key made for this run paid every fee and merged back into the project's owner account at the end. No relayer was used." },
      smartAccount: {
        address: wallet,
        wasm: SMART_ACCOUNT_WASM,
        deployed: summarize(created),
        ownerKey: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", verifier: ED25519_VERIFIER, publicKey: Buffer.from(accountOwner.key.rawPublicKey()).toString("hex") },
      },
      vault: {
        address: vault,
        owner: config.owner,
        pool,
        deploy: deploy.sent,
        funding: { from: owner.publicKey(), xlmToAccount: { amount: COLLATERAL, transfer: xlmSent }, usdcToVault: { amount: INTEREST_MARGIN, transfer: marginSent } },
        deposited: { asset: "XLM", amount: COLLATERAL, ...deposited.sent },
        borrowed: { amount: BORROW, ...borrowed.sent },
      },
      schedule: {
        rule: { id: ruleId, context: "CallContract on the vault", signers: "the scheduler key alone", added: added.sent, signedBy: "the owner key" },
        scheduler: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", publicKey: schedulerKey },
        limits: { function: "repay", maxAmount: REPAY_CAP, periodSeconds: PERIOD_SECONDS, notBefore },
      },
      repayment: { ...repaid.sent, paidAt, signedBy: "the scheduler key alone", amount: REPAY_CAP, before: beforeRepay, after: afterRepay },
      refusals: {
        note: "Each was simulated with the signatures it would carry and the network's own auth enforcement, and never sent. The codes are every contract error in the simulation's diagnostics: the policy's, then the account's.",
        ...refusals,
      },
      revoke: {
        removed: revoked.sent,
        call: "remove_context_rule, which removes the rule and the policy's schedule with it. Veltrin never revokes a schedule with remove_policy, which would leave the scheduler a signer of a rule with no limits.",
        scheduleAfter: null,
        nextRepayment: afterRevoke,
      },
      unwound,
      unit: "Stellar's seven decimals for USDC and XLM. Debt and collateral shares are the pool's own units",
    },
    "policy",
  );
  runKeys.release();
} catch (error) {
  console.error(`the run failed, so what it holds goes back to ${owner.publicKey()}`);
  const left = funds;
  const unwound = left
    ? await retried("unwinding", () => unwind(left.wallet, left.vault, left.pool)).then(
        (done) => (console.error(`unwound: ${JSON.stringify(done, (_, value: unknown) => (typeof value === "bigint" ? value.toString() : value))}`), true),
        (failed: unknown) => (console.error(`unwinding failed too: ${failed instanceof Error ? failed.message : String(failed)}`), false),
      )
    : true;
  const merged = await retried("merging the fee key back", () => fees.merge()).then(
    (hash) => (console.error(`fee key merged back in ${hash}`), true),
    (failed: unknown) => (console.error(`merging the fee key back failed: ${failed instanceof Error ? failed.message : String(failed)}`), false),
  );
  if (unwound && merged) runKeys.release();
  else console.error(`the run's keys stay in ${runKeys.path} until \`pnpm gate scripts/sweep-gate-keys.ts\` returns what they hold`);
  throw error;
}
