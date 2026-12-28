/**
 * Records one real automatic repayment on testnet, end to end through what's deployed: the live API
 * builds the rule, the owner signs it and sends it through the API's fee relay, and Veltrin's worker,
 * holding the scheduler key, repays the vault's debt from its cash on its own, with no signature from
 * the owner and the fee paid by the relay.
 *
 * A throwaway key deploys an OpenZeppelin smart account (stellar-accounts v0.8.0) whose one signer is
 * an Ed25519 owner key, standing in for a passkey. The owner key deploys the account's vault, pledges
 * XLM the project's owner account sent the account, and borrows USDC, which the vault keeps as cash.
 * It then asks the API for a daily cap, signs the `add_context_rule` call the API returns, relays it,
 * and the API turns the rule on only once the chain shows the cap it asked for. The run waits for the
 * worker's repayment and checks it on the chain: signed by the scheduler key alone, paid by the relay's
 * fee account, the cash and the pool's debt down by the same amount. The owner key then revokes the
 * rule in one step, `remove_context_rule` through the relay, and the API drops it.
 *
 * At the end, or as soon as a step fails, the owner key repays the rest, withdraws the XLM and the
 * cash, sends both back to the project's owner account, and the fee key merges back into it. Until
 * then the run's keys wait in `internal/gate-keys/` for `pnpm gate scripts/sweep-gate-keys.ts`.
 *
 *   pnpm gate scripts/gates/automatic-repayment.ts
 */
import { Keypair, scValToNative, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { vaultOf } from "@veltrin/chains/addresses";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_POLICY, VAULT_POLICY_WASM, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation } from "@veltrin/chains/owner";
import { policySchedule } from "@veltrin/chains/policy";
import { arg, contractWasm, server, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv } from "@veltrin/chains/util";
import { vaultPool, vaultRead } from "@veltrin/chains/vault";
import { record } from "./lib/evidence.ts";
import { callOf, emptyHeld, feePayer, hostFunction, retried, send, sent, vaultPosition, type Signed, type VaultPosition } from "./lib/policy-run.ts";
import { keepRunKeys } from "./lib/run-keys.ts";
import { authSigners, signAccountEntry, type Ed25519Signer } from "./lib/smart-account.ts";

const API = process.env.VELTRIN_API || "https://api.veltrin.xyz";
const FEE_KEY_XLM = "20";
/** XLM the account pledges, in Stellar's seven decimals: enough collateral for the borrow at testnet prices. */
const COLLATERAL = 30_0000000n;
/** USDC the vault borrows, which it keeps as cash until it repays. */
const BORROW = 1_0000000n;
/** The daily cap the owner asks the API for, below the debt, so the repayment shows the cap holding. */
const CAP = "0.3";
const CAP_UNITS = 3000000n;
/** Cash beyond the borrow, so the owner key can repay the interest too when the run unwinds. */
const INTEREST_MARGIN = 1000000n;
/** The worker looks every minute and waits 30 seconds past due, so a few minutes is plenty. */
const WAIT_FOR_WORKER_MS = 8 * 60_000;
const SIGNATURE_LEDGERS = 60;
/** The account's own first rule, made by its constructor, which its owner signs under. */
const OWNER_RULE = 0;

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const fees = feePayer(owner);
const { key: feeKey } = fees;
const accountOwner: Ed25519Signer = { verifier: ED25519_VERIFIER, key: Keypair.random() };

interface RuleView {
  id: string;
  status: "asked" | "live" | "removed";
  cap: string;
  ruleId: number | null;
  repayments: { tx: string; amount: string; sentAt: string; status: "sent" | "landed" | "failed"; ledger: number | null }[];
}

async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await response.text();
  assert(response.ok, `${method} ${path} answered ${response.status}: ${text}`);
  return JSON.parse(text) as T;
}

/** Signs the account's auth entries the API built with the owner key and sends them through the API's fee relay. */
async function relayAsOwner(built: { func: string; auth: string[] }): Promise<{ hash: string; ledger: number; returned: unknown; payer: string }> {
  const expiration = (await server.getLatestLedger()).sequence + SIGNATURE_LEDGERS;
  const auth = built.auth.map((entry) => signAccountEntry(xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"), accountOwner, OWNER_RULE, expiration).toXdr("base64"));
  const { data } = await api<{ data: { hash: string; status: string; ledger?: number } }>("POST", "/relay", { func: built.func, auth });
  assert(data.status === "SUCCESS" && data.ledger !== undefined, `the relay's ${data.hash} ended ${data.status}`);
  const found = await server.getTransaction(data.hash);
  assert(found.status === "SUCCESS", `${data.hash} isn't a successful transaction`);
  return { hash: data.hash, ledger: data.ledger, returned: found.returnValue ? scValToNative(found.returnValue) : null, payer: await sourceOf(data.hash) };
}

/** The account that paid a transaction's fee. */
async function sourceOf(hash: string): Promise<string> {
  const found = await server._getTransaction(hash);
  assert(found.envelopeXdr !== undefined, `${hash} has no envelope`);
  const transaction = TransactionBuilder.fromXDR(found.envelopeXdr, STELLAR.passphrase);
  return "feeSource" in transaction ? transaction.feeSource : transaction.source;
}

async function workerRepayment(vault: string): Promise<RuleView["repayments"][number]> {
  const until = Date.now() + WAIT_FOR_WORKER_MS;
  while (Date.now() < until) {
    const { rule } = await api<{ rule: RuleView | null }>("GET", `/vaults/${vault}/repay-rule`);
    const landed = rule?.repayments.find(({ status }) => status === "landed");
    if (landed) return landed;
    const failed = rule?.repayments.find(({ status }) => status === "failed");
    assert(!failed, `the worker's repayment ${failed?.tx} failed`);
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  throw new Error(`the worker didn't repay ${vault} within ${WAIT_FOR_WORKER_MS / 60_000} minutes`);
}

const asOwner = (wallet: string, func: xdr.HostFunction): Promise<Signed> => fees.signedBy(wallet, accountOwner, OWNER_RULE, func);
const position = (vault: string, pool: string): Promise<VaultPosition> => vaultPosition(owner, vault, pool);
const unwind = (wallet: string, vault: string) => emptyHeld(owner, fees, accountOwner, OWNER_RULE, { wallet, vault });

assert((await contractWasm(VAULT_POLICY)) === VAULT_POLICY_WASM, `${VAULT_POLICY} doesn't run the policy code this tree builds`);
const offered = await api<{ offered: boolean }>("GET", "/vaults/CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX/repay-rule");
assert(offered.offered, `${API} offers no automatic repayment`);
/** Written only once the checks above pass, so a run that never funds its keys leaves nothing to sweep. */
const runKeys = keepRunKeys("scripts/gates/automatic-repayment.ts", owner.publicKey(), feeKey, { accountOwner: accountOwner.key });
const fundedFeeKey = await fees.fund(FEE_KEY_XLM);
/** Set once the vault exists, so a failure from then on empties it as well as merging the fee key back. */
let funds: { wallet: string; vault: string } | undefined;
/** Set once the rule is on the account, so a failure from then on removes it too. */
let installed: { wallet: string; vault: string; id: string; ruleId: number } | undefined;

try {
  const { wallet, created } = await fees.deploySmartAccount(accountOwner);
  const vault = vaultOf(wallet);
  runKeys.holds({ wallet, vault, signer: "accountOwner", rule: OWNER_RULE });
  const deploy = sent(await asOwner(wallet, hostFunction(deployVaultOperation(wallet))), "the owner key deploys the vault");
  assert((await contractWasm(vault)) === VAULT_WASM, `${vault} doesn't run this tree's vault code`);
  const config = await vaultRead<{ owner: string }>(owner, vault, "config");
  assert(config.owner === wallet, `the vault's owner is ${config.owner}, not the smart account`);
  const pool = await vaultPool(owner, vault);
  funds = { wallet, vault };
  const xlmSent = await send(owner, STELLAR.xlm, wallet, COLLATERAL);
  const marginSent = await send(owner, STELLAR.usdc, vault, INTEREST_MARGIN);
  const deposited = sent(await asOwner(wallet, callOf(vault, "deposit", [arg.address(STELLAR.xlm), arg.i128(COLLATERAL)])), "the owner key pledges the XLM");
  const borrowed = sent(await asOwner(wallet, callOf(vault, "borrow", [arg.i128(BORROW)])), "the owner key borrows");

  const asked = await api<RuleView & { func: string; auth: string[] }>("POST", `/vaults/${vault}/repay-rule`, { cap: CAP });
  assert(asked.status === "asked", `the API's rule is ${asked.status}, not asked`);
  const added = await relayAsOwner(asked);
  const ruleId = Number((added.returned as { id: number }).id);
  installed = { wallet, vault, id: asked.id, ruleId };
  console.error(`the owner key added rule ${ruleId} through the relay: ${added.hash}`);
  const schedule = await policySchedule(owner.publicKey(), wallet, ruleId);
  assert(schedule !== null && schedule.kind === "repay" && schedule.maxAmount === CAP_UNITS, `the policy holds ${JSON.stringify(schedule, (_, v: unknown) => (typeof v === "bigint" ? String(v) : v))} for rule ${ruleId}`);
  const beforeRepay = await position(vault, pool);
  const confirmed = await api<RuleView>("POST", `/vaults/${vault}/repay-rule/${asked.id}/confirm`, { ruleId });
  assert(confirmed.status === "live", `the API's rule is ${confirmed.status} after confirming`);
  console.error(`the API turned rule ${ruleId} on; waiting for the worker`);

  const repayment = await workerRepayment(vault);
  console.error(`the worker repaid ${repayment.amount} in ${repayment.tx}`);
  const signers = await authSigners(repayment.tx, wallet);
  assert(
    signers.length === 1 && signers[0]!.verifier === ED25519_VERIFIER && signers[0]!.key === schedule.scheduler.publicKey,
    `${repayment.tx} was signed by ${JSON.stringify(signers)}, not the scheduler key alone`,
  );
  const schedulerAddress = StrKey.encodeEd25519PublicKey(Buffer.from(schedule.scheduler.publicKey, "hex"));
  const repaymentPayer = await sourceOf(repayment.tx);
  assert(repaymentPayer === added.payer, `${repayment.tx} was paid by ${repaymentPayer}, not the relay's fee account ${added.payer}`);
  assert(repaymentPayer !== schedulerAddress, `the scheduler key paid ${repayment.tx}'s fee itself`);
  const afterRepay = await position(vault, pool);
  assert(beforeRepay.cash - afterRepay.cash === CAP_UNITS, `the repayment took ${beforeRepay.cash - afterRepay.cash} of cash, not the cap ${CAP_UNITS}`);
  assert(afterRepay.debtShares < beforeRepay.debtShares, `the pool's debt shares didn't go down: ${beforeRepay.debtShares} to ${afterRepay.debtShares}`);
  const paidAt = (await policySchedule(owner.publicKey(), wallet, ruleId))?.lastPaid;

  const removing = await api<{ func: string; auth: string[] }>("POST", `/vaults/${vault}/repay-rule/remove`);
  const removed = await relayAsOwner(removing);
  console.error(`the owner key removed rule ${ruleId} through the relay: ${removed.hash}`);
  const dropped = await api<RuleView>("POST", `/vaults/${vault}/repay-rule/${asked.id}/removed`);
  assert(dropped.status === "removed", `the API's rule is ${dropped.status} after removing it`);
  assert((await policySchedule(owner.publicKey(), wallet, ruleId)) === null, `the policy still holds the schedule of rule ${ruleId}`);
  installed = undefined;

  const unwound = await unwind(wallet, vault);
  const merged = await fees.merge();

  await record(
    `automatic-repayment-${VAULT_POLICY_WASM.slice(0, 12)}`,
    {
      meaning:
        "Veltrin's deployed worker repaid a smart account's vault's debt from the vault's cash on its own, signed by the worker's scheduler key alone under a rule the account's owner installed through the deployed API, up to the daily cap the owner asked for. The API's fee relay paid every fee of the rule and the repayment, so the scheduler key holds no XLM. The owner then revoked the rule in one step and the API dropped it. The owner key is an Ed25519 key standing in for a passkey. The policy is new Veltrin code and has not been audited.",
      api: API,
      policy: { address: VAULT_POLICY, wasm: VAULT_POLICY_WASM, audit: "New Veltrin code. It has not been audited." },
      fees: {
        relay: { payer: added.payer, note: "The API's fee relay paid for the owner's add_context_rule and remove_context_rule and the worker's repayment." },
        runKey: { payer: feeKey.publicKey(), funded: fundedFeeKey, mergedBack: merged, note: "A throwaway key made for this run deployed the account and the vault, funded them, and unwound them, then merged back into the project's owner account." },
      },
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
      rule: {
        apiId: asked.id,
        ruleId,
        askedCap: CAP,
        added: { hash: added.hash, ledger: added.ledger, signedBy: "the owner key", sentBy: "the API's fee relay" },
        onChain: { kind: schedule.kind, vault: schedule.vault, maxAmount: schedule.maxAmount, periodSeconds: schedule.periodSeconds, notBefore: schedule.notBefore },
        scheduler: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", verifier: schedule.scheduler.verifier, publicKey: schedule.scheduler.publicKey, address: schedulerAddress },
        confirmedBy: "the API, once the chain showed the cap, period, vault and scheduler key it asked for",
      },
      repayment: { ...repayment, paidAt, signedBy: "the scheduler key alone", sentBy: "Veltrin's worker", paidBy: repaymentPayer, before: beforeRepay, after: afterRepay },
      revoke: {
        removed: { hash: removed.hash, ledger: removed.ledger, signedBy: "the owner key", sentBy: "the API's fee relay" },
        call: "remove_context_rule, which removes the rule and the policy's schedule with it. Veltrin never revokes a schedule with remove_policy, which would leave the scheduler a signer of a rule with no limits.",
        scheduleAfter: null,
        apiAfter: dropped.status,
      },
      unwound,
      unit: "Stellar's seven decimals for USDC and XLM, except the API's amounts, which are in USDC. Debt and collateral shares are the pool's own units",
    },
    "policy",
  );
  runKeys.release();
} catch (error) {
  console.error(`the run failed, so what it holds goes back to ${owner.publicKey()}`);
  const rule = installed;
  if (rule) {
    await retried("removing the rule", async () => {
      sent(await asOwner(rule.wallet, callOf(rule.wallet, "remove_context_rule", [arg.u32(rule.ruleId)])), "the owner key removes the rule");
      await api("POST", `/vaults/${rule.vault}/repay-rule/${rule.id}/removed`);
    }).catch((failed: unknown) => console.error(`removing the rule failed too: ${failed instanceof Error ? failed.message : String(failed)}`));
  }
  const left = funds;
  const unwound = left
    ? await retried("unwinding", () => unwind(left.wallet, left.vault)).then(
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
