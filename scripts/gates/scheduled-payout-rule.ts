/**
 * Records one real scheduled payout for a vault a smart account owns, end to end through what's
 * deployed: the live API builds the schedule's rule, the owner signs it and sends it through the API's
 * fee relay, and Veltrin's worker, holding the scheduler key, pays the run that is due on its own, with
 * no signature from the owner and the fee paid by the relay. Circle's forwarder mints the payment on
 * Base Sepolia.
 *
 * A throwaway key deploys an OpenZeppelin smart account (stellar-accounts v0.8.0) whose one signer is
 * an Ed25519 owner key, standing in for a passkey. The owner key deploys the account's vault, which the
 * project's owner account funds with USDC cash. The API refuses a schedule for this account that could
 * borrow, then builds a weekly one from cash that starts today. The owner key signs the
 * `add_context_rule` call the API returns, the relay sends it, and the API lists the schedule only once
 * the chain shows the rule it asked for. The run waits for the worker's payout and checks it on the
 * chains: signed by the scheduler key alone, paid by the relay's fee account, delivered on Base. The
 * owner key then cancels the schedule in one step, `remove_context_rule` through the relay, and the API
 * drops it.
 *
 * At the end, or as soon as a step fails, the owner key withdraws the cash and sends it back to the
 * project's owner account, and the fee key merges back into it. Until then the run's keys wait in
 * `internal/gate-keys/` for `pnpm gate scripts/sweep-gate-keys.ts`.
 *
 *   pnpm gate scripts/gates/scheduled-payout-rule.ts
 */
import { Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { keccak256, parseUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { vaultOf } from "@veltrin/chains/addresses";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { BASE_SEPOLIA, ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_POLICY, VAULT_POLICY_WASM, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation } from "@veltrin/chains/owner";
import { policySchedule } from "@veltrin/chains/policy";
import { arg, contractWasm, summarize } from "@veltrin/chains/stellar";
import { assert, requireEnv, sleep } from "@veltrin/chains/util";
import { evmRecipient, vaultPool, vaultRead } from "@veltrin/chains/vault";
import { record } from "./lib/evidence.ts";
import { feeSourceOf, LIVE_API, liveApi, relayAs } from "./lib/live-api.ts";
import { callOf, emptyHeld, feePayer, hostFunction, retried, send, sent, type Signed } from "./lib/policy-run.ts";
import { keepRunKeys } from "./lib/run-keys.ts";
import { authSigners, type Ed25519Signer } from "./lib/smart-account.ts";

const FEE_KEY_XLM = "20";
/** USDC each run pays, as the API takes it. */
const AMOUNT = "1";
/** Room for two runs, so the schedule's limit is not what stops it. */
const MAX_TOTAL = "2";
const MEMO = "Studio rent share, paid weekly";
const EVERY_DAYS = 7;
/** Cash for one run and Circle's forwarding fee, in Stellar's seven decimals. What's left goes back. */
const CASH = 1_5000000n;
/** The worker looks every minute, and a standard transfer takes Circle about fifteen minutes to attest. */
const WAIT_FOR_PAYOUT_MS = 25 * 60_000;
const POLL_MS = 15_000;
/** The account's own first rule, made by its constructor, which its owner signs under. */
const OWNER_RULE = 0;

interface Run {
  dueOn: string;
  status: "ready" | "paying" | "paid" | "needs_attention" | "skipped" | "limit_reached";
  quote: string | null;
  transfer: string | null;
}

interface ScheduleView {
  id: string;
  confirmed: boolean;
  cancelled: boolean;
  signedBy: "owner" | "veltrin_scheduler";
  funding: string;
  open: string | null;
  rule: { ruleId: number | null; maxBurn: string; maxFee: string; periodSeconds: number } | null;
  runs: Run[];
  upcoming: string[];
}

interface ReceiptView {
  id: string;
  delivered: string | null;
  chain: { key: string; name: string } | null;
  scheduled: { schedule: string; dueOn: string; memo: string; everyDays: number } | null;
  transactions: { burn: { chain: string; hash: string; url: string }; mint: { chain: string; hash: string; url: string } | null };
}

const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const payee = privateKeyToAccount(keccak256(requireEnv("BASE_SECRET") as Hex)).address;
const fees = feePayer(owner);
const { key: feeKey } = fees;
const accountOwner: Ed25519Signer = { verifier: ED25519_VERIFIER, key: Keypair.random() };
const today = new Date().toISOString().slice(0, 10);

const asOwner = (wallet: string, func: xdr.HostFunction): Promise<Signed> => fees.signedBy(wallet, accountOwner, OWNER_RULE, func);
const unwind = (wallet: string, vault: string) => emptyHeld(owner, fees, accountOwner, OWNER_RULE, { wallet, vault });

const terms = (vault: string, allowCredit: boolean) => ({
  vault,
  destination: "base-sepolia",
  recipient: payee,
  amount: AMOUNT,
  everyDays: EVERY_DAYS,
  startsOn: today,
  maxTotal: MAX_TOTAL,
  memo: MEMO,
  allowCredit,
});

/** What the API answers to a request it should refuse, without treating the refusal as a failed run. */
async function refusal(path: string, body: unknown): Promise<{ status: number; error: string }> {
  const response = await fetch(`${LIVE_API}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  const answer = (await response.json()) as { error?: string };
  assert(!response.ok, `${path} accepted ${JSON.stringify(body)}`);
  return { status: response.status, error: answer.error ?? "no reason given" };
}

/** Waits for the worker to pay today's run and Circle to deliver it. */
async function paidRun(id: string): Promise<Run> {
  const until = Date.now() + WAIT_FOR_PAYOUT_MS;
  let last = "";
  while (Date.now() < until) {
    const view = await liveApi<ScheduleView>("GET", `/schedules/${id}`);
    const run = view.runs.find(({ dueOn }) => dueOn === today);
    assert(run?.status !== "needs_attention", `today's run of ${id} needs attention: ${JSON.stringify(run)}`);
    if (run?.status === "paid") return run;
    if (run && run.status !== last) console.error(`today's run is ${run.status}${run.transfer ? `, transfer ${run.transfer}` : ""}`);
    last = run?.status ?? "";
    await sleep(POLL_MS);
  }
  throw new Error(`the worker didn't pay today's run of ${id} within ${WAIT_FOR_PAYOUT_MS / 60_000} minutes`);
}

assert((await contractWasm(VAULT_POLICY)) === VAULT_POLICY_WASM, `${VAULT_POLICY} doesn't run the policy code this tree builds`);
/** Written only once the checks above pass, so a run that never funds its keys leaves nothing to sweep. */
const runKeys = keepRunKeys("scripts/gates/scheduled-payout-rule.ts", owner.publicKey(), feeKey, { accountOwner: accountOwner.key });
const fundedFeeKey = await fees.fund(FEE_KEY_XLM);
/** Set once the vault exists, so a failure from then on empties it as well as merging the fee key back. */
let funds: { wallet: string; vault: string } | undefined;
/** Set once the rule is on the account, so a failure from then on removes it and cancels the schedule too. */
let installed: { wallet: string; id: string; ruleId: number } | undefined;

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
  const cashSent = await send(owner, STELLAR.usdc, vault, CASH);

  const withCredit = await refusal("/schedules", terms(vault, true));
  assert(withCredit.status === 422, `a schedule that could borrow got ${withCredit.status}: ${withCredit.error}`);

  const asked = await liveApi<ScheduleView & { func: string; auth: string[] }>("POST", "/schedules", terms(vault, false));
  assert(!asked.confirmed && asked.signedBy === "veltrin_scheduler", `the API's new schedule is ${JSON.stringify({ confirmed: asked.confirmed, signedBy: asked.signedBy })}`);
  const added = await relayAs(accountOwner, OWNER_RULE, asked);
  const ruleId = Number((added.returned as { id: number }).id);
  installed = { wallet, id: asked.id, ruleId };
  console.error(`the owner key added rule ${ruleId} through the relay: ${added.hash}`);
  const onChain = await policySchedule(owner.publicKey(), wallet, ruleId);
  assert(
    onChain !== null &&
      onChain.kind === "pay_out" &&
      onChain.vault === vault &&
      onChain.payout?.recipient === Buffer.from(evmRecipient(payee)).toString("hex") &&
      onChain.payout.domain === BASE_SEPOLIA.domain,
    `the policy holds ${JSON.stringify(onChain, (_, v: unknown) => (typeof v === "bigint" ? String(v) : v))} for rule ${ruleId}`,
  );

  const confirmed = await liveApi<ScheduleView>("POST", `/schedules/${asked.id}/confirm`, { ruleId, hash: added.hash });
  assert(confirmed.confirmed && confirmed.open === today, `the API's schedule after confirming: ${JSON.stringify({ confirmed: confirmed.confirmed, open: confirmed.open })}`);
  console.error(`the API listed schedule ${asked.id}; waiting for the worker to pay today's run`);
  const cashBefore = await vaultRead<bigint>(owner, vault, "cash");
  const heldBefore = await baseUsdcBalance(payee);

  const run = await paidRun(asked.id);
  assert(run.transfer !== null && run.quote !== null, `today's run is paid but names no transfer or quote: ${JSON.stringify(run)}`);
  const receipt = await liveApi<ReceiptView>("GET", `/receipts/${run.transfer}`);
  assert(receipt.scheduled?.schedule === asked.id && receipt.scheduled.dueOn === today, `the receipt doesn't name the run: ${JSON.stringify(receipt.scheduled)}`);
  const burn = receipt.transactions.burn.hash;
  console.error(`the worker paid today's run in ${burn}`);
  const signers = await authSigners(burn, wallet);
  assert(
    signers.length === 1 && signers[0]!.verifier === ED25519_VERIFIER && signers[0]!.key === onChain.scheduler.publicKey,
    `${burn} was signed by ${JSON.stringify(signers)}, not the scheduler key alone`,
  );
  const schedulerAddress = StrKey.encodeEd25519PublicKey(Buffer.from(onChain.scheduler.publicKey, "hex"));
  const payoutPayer = await feeSourceOf(burn);
  assert(payoutPayer === added.payer, `${burn} was paid by ${payoutPayer}, not the relay's fee account ${added.payer}`);
  assert(payoutPayer !== schedulerAddress, `the scheduler key paid ${burn}'s fee itself`);
  const quote = await liveApi<{ recipientGetsAtLeast: string; burn: string; maxFee: string; recommended: string }>("GET", `/quotes/${run.quote}`);
  const received = (await baseUsdcBalance(payee)) - heldBefore;
  assert(received >= parseUnits(quote.recipientGetsAtLeast, 6), `the payee received ${received}, promised at least ${quote.recipientGetsAtLeast}`);
  const cashAfter = await vaultRead<bigint>(owner, vault, "cash");
  const paidAt = (await policySchedule(owner.publicKey(), wallet, ruleId))?.lastPaid;

  const cancelling = await liveApi<ScheduleView & { func: string; auth: string[] }>("POST", `/schedules/${asked.id}/cancel`);
  const removed = await relayAs(accountOwner, OWNER_RULE, cancelling);
  console.error(`the owner key removed rule ${ruleId} through the relay: ${removed.hash}`);
  const dropped = await liveApi<ScheduleView>("POST", `/schedules/${asked.id}/cancel/confirm`, {});
  assert(dropped.cancelled && dropped.upcoming.length === 0, `the API's schedule after cancelling: ${JSON.stringify({ cancelled: dropped.cancelled, upcoming: dropped.upcoming })}`);
  assert((await policySchedule(owner.publicKey(), wallet, ruleId)) === null, `the policy still holds the schedule of rule ${ruleId}`);
  installed = undefined;

  const unwound = await unwind(wallet, vault);
  const merged = await fees.merge();

  await record(
    `scheduled-payout-rule-${VAULT_POLICY_WASM.slice(0, 12)}`,
    {
      meaning:
        "Veltrin's deployed worker paid a weekly schedule's first run from a smart account's vault on its own, signed by the worker's scheduler key alone under a rule the account's owner installed through the deployed API, and Circle's forwarder delivered it on Base Sepolia. The API refused the same schedule when it could borrow, since the rule lets the scheduler key call pay_out and nothing else. The API's fee relay paid every fee of the rule and the payout, so the scheduler key holds no XLM. The owner then cancelled the schedule in one step and the API dropped it. The owner key is an Ed25519 key standing in for a passkey. The policy is new Veltrin code and has not been audited.",
      api: LIVE_API,
      policy: { address: VAULT_POLICY, wasm: VAULT_POLICY_WASM, audit: "New Veltrin code. It has not been audited." },
      fees: {
        relay: { payer: added.payer, note: "The API's fee relay paid for the owner's add_context_rule and remove_context_rule and the worker's payout." },
        runKey: { payer: feeKey.publicKey(), funded: fundedFeeKey, mergedBack: merged, note: "A throwaway key made for this run deployed the account and the vault, funded the vault, and unwound it, then merged back into the project's owner account." },
      },
      smartAccount: {
        address: wallet,
        wasm: SMART_ACCOUNT_WASM,
        deployed: summarize(created),
        ownerKey: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", verifier: ED25519_VERIFIER, publicKey: Buffer.from(accountOwner.key.rawPublicKey()).toString("hex") },
      },
      vault: { address: vault, owner: config.owner, pool, deploy: deploy.sent, cash: { from: owner.publicKey(), amount: CASH, transfer: cashSent } },
      refused: { scheduleThatCouldBorrow: withCredit },
      schedule: {
        apiId: asked.id,
        terms: terms(vault, false),
        funding: confirmed.funding,
        signedBy: confirmed.signedBy,
        rule: {
          ruleId,
          asked: asked.rule,
          added: { hash: added.hash, ledger: added.ledger, signedBy: "the owner key", sentBy: "the API's fee relay" },
          onChain: {
            kind: onChain.kind,
            vault: onChain.vault,
            maxAmount: onChain.maxAmount,
            periodSeconds: onChain.periodSeconds,
            notBefore: onChain.notBefore,
            recipient: payee,
            domain: onChain.payout.domain,
            maxFee: onChain.payout.maxFee,
          },
          scheduler: { kind: "Ed25519, through smart-account-kit's Ed25519 verifier", verifier: onChain.scheduler.verifier, publicKey: onChain.scheduler.publicKey, address: schedulerAddress },
          confirmedBy: "the API, once the chain showed that transaction adding the rule this schedule asked for, with its recipient, chain, amount, fee, period, vault and scheduler key",
        },
      },
      run: {
        dueOn: today,
        quote: run.quote,
        transfer: run.transfer,
        status: run.status,
        review: { plan: quote.recommended, recipientGetsAtLeast: quote.recipientGetsAtLeast, burn: quote.burn, maxFee: quote.maxFee },
        burn: { ...receipt.transactions.burn, paidAt, signedBy: "the scheduler key alone", sentBy: "Veltrin's worker", paidBy: payoutPayer },
        mint: receipt.transactions.mint,
        receipt: { path: `/receipts/${receipt.id}`, chain: receipt.chain, delivered: receipt.delivered, scheduled: receipt.scheduled },
        receivedOnBase: received,
        cashBefore,
        cashAfter,
      },
      cancel: {
        removed: { hash: removed.hash, ledger: removed.ledger, signedBy: "the owner key", sentBy: "the API's fee relay" },
        call: "remove_context_rule, which removes the rule and the policy's schedule with it. Veltrin never revokes a schedule with remove_policy, which would leave the scheduler a signer of a rule with no limits.",
        scheduleAfter: null,
        apiAfter: { cancelled: dropped.cancelled, upcoming: dropped.upcoming },
      },
      unwound,
      unit: "Stellar's seven decimals for the vault's cash and the rule's amounts, CCTP's six for what arrived on Base, and USDC for the API's amounts",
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
      await liveApi("POST", `/schedules/${rule.id}/cancel/confirm`, {});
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
