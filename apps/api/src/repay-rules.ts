/**
 * Automatic repayment for a vault a smart account owns. The owner asks for a daily cap, signs the
 * account's `add_context_rule` call this returns, and sends it through the fee relay. That rule lets
 * Veltrin's scheduler key call the vault's `repay` and nothing else, up to the cap once a day, through
 * Veltrin's vault policy. The API lists the rule only once the chain shows exactly those limits, and
 * drops it once the chain no longer has it. The owner revokes it in one step, by removing the rule.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, VAULT_POLICY } from "@veltrin/chains/network";
import type { ContextRule } from "@veltrin/chains/account-rules";
import { addRepayRule, DAY_SECONDS, removeRule, type ExternalSigner, type PolicySchedule } from "@veltrin/chains/policy";
import type { Call } from "@veltrin/chains/stellar";
import { formatUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import {
  askForRepayRule,
  confirmRepayRule,
  findRepayRule,
  liveRepayRule,
  markRepayRuleRemoved,
  repaymentsOf,
  type RepayRule,
} from "@veltrin/store/repay-rules";
import { amount, record, refuse } from "./payments.ts";

const STELLAR_DECIMALS = 7;
const MAX_CAP = 1_000_000n * 10_000_000n;
/** The name the account shows for the rule. The account refuses one over 20 characters. */
export const REPAY_RULE_NAME = "Automatic repayment";

/** What automatic repayment needs from the chain, so it can be tested without one. */
export interface RepayRuleChain {
  /** The vault's owner. Refuses a contract that isn't a Veltrin vault. */
  ownerOf(vault: string): Promise<string>;
  /** The sha256 of the code `contract` runs, or null if there's no contract. */
  wasmOf(contract: string): Promise<string | null>;
  /** The policy's schedule for one of `wallet`'s rules, or null if the rule has none. */
  schedule(wallet: string, ruleId: number): Promise<PolicySchedule | null>;
  /** Every rule the smart account has. */
  rulesOf(wallet: string): Promise<ContextRule[]>;
  /** `call` as a host function with the auth entries the account must sign. Throws if it would fail. */
  buildForSigners(call: Call): Promise<{ func: string; auth: string[] }>;
}

/** Reads the scheduler's public key, a Stellar G address, as the account's signer through the Ed25519 verifier. */
export function schedulerSigner(publicKey: string | undefined): ExternalSigner | null {
  if (!publicKey) return null;
  if (!StrKey.isValidEd25519PublicKey(publicKey)) throw new Error("SCHEDULER_PUBLIC_KEY must be a Stellar public key, G...");
  return { verifier: ED25519_VERIFIER, publicKey: StrKey.decodeEd25519PublicKey(publicKey) };
}

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

/** The smart account that owns `vault`, refusing a vault an account owns or one whose owner runs other code. */
async function walletOf(chain: RepayRuleChain, vault: string): Promise<string> {
  if (!StrKey.isValidContract(vault)) refuse("vault must be a contract address");
  const owner = await chain.ownerOf(vault);
  if (!StrKey.isValidContract(owner)) refuse("automatic repayment is for a vault a passkey account owns. A Stellar account repays from its own wallet", 422);
  if ((await chain.wasmOf(owner)) !== SMART_ACCOUNT_WASM) refuse("this vault's owner isn't a smart account Veltrin supports", 422);
  return owner;
}

/** Whether the account already has a rule that repays `vault`, on record here or not. A second one would double the daily cap. */
async function repaysOnChain(chain: RepayRuleChain, wallet: string, vault: string): Promise<boolean> {
  const guarded = (await chain.rulesOf(wallet)).filter(({ policies }) => policies.includes(VAULT_POLICY));
  const schedules = await Promise.all(guarded.map(({ id }) => chain.schedule(wallet, id)));
  return schedules.some((schedule) => schedule?.kind === "repay" && schedule.vault === vault);
}

async function show(sql: Database, rule: RepayRule) {
  const repayments = await repaymentsOf(sql, rule.id);
  return {
    id: rule.id,
    vault: rule.vault,
    wallet: rule.wallet,
    cap: formatUnits(rule.maxAmount, STELLAR_DECIMALS),
    periodSeconds: rule.periodSeconds,
    ruleId: rule.ruleId,
    status: rule.removedAt ? "removed" : rule.confirmedAt ? "live" : "asked",
    repayments: repayments.map(({ tx, amount: repaid, sentAt, status, ledger }) => ({
      tx,
      amount: formatUnits(repaid, STELLAR_DECIMALS),
      sentAt: sentAt.toISOString(),
      status,
      ledger,
    })),
  };
}

export async function getRepayRule(sql: Database, scheduler: ExternalSigner | null, vault: string) {
  if (!StrKey.isValidContract(vault)) refuse("vault must be a contract address");
  const rule = await liveRepayRule(sql, vault);
  return { offered: scheduler !== null, rule: rule ? await show(sql, rule) : null };
}

/** Saves the owner's ask and returns the account call that installs it, for the owner to sign. */
export async function askForAutomaticRepayment(sql: Database, chain: RepayRuleChain, scheduler: ExternalSigner | null, vault: string, input: unknown, now = Date.now()) {
  const signer = scheduler ?? refuse("automatic repayment is off on this server", 503);
  const cap = amount(record(input), "cap", STELLAR_DECIMALS);
  if (cap <= 0n || cap > MAX_CAP) refuse("cap must be above zero and at most 1,000,000 USDC");
  const wallet = await walletOf(chain, vault);
  if (await liveRepayRule(sql, vault)) refuse("this vault already repays automatically. Remove that rule first to set another cap", 409);
  if (await repaysOnChain(chain, wallet, vault)) refuse("the account already has a rule that repays this vault. Remove it first to set another cap", 409);
  const notBefore = new Date(seconds(new Date(now)) * 1000);
  const rule = await askForRepayRule(sql, { vault, wallet, maxAmount: cap, periodSeconds: DAY_SECONDS, notBefore });
  const call = addRepayRule(wallet, REPAY_RULE_NAME, { vault, maxAmount: cap, periodSeconds: DAY_SECONDS, notBefore: seconds(notBefore), scheduler: signer });
  let built;
  try {
    built = await chain.buildForSigners(call);
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this rule now. Try again", 409);
  }
  return { ...(await show(sql, rule)), func: built.func, auth: built.auth };
}

/** Lists the rule once the chain shows exactly what the owner asked for, under the account's rule `ruleId`. */
export async function confirmAutomaticRepayment(sql: Database, chain: RepayRuleChain, scheduler: ExternalSigner | null, vault: string, id: string, input: unknown) {
  const signer = scheduler ?? refuse("automatic repayment is off on this server", 503);
  const rule = (await findRepayRule(sql, id)) ?? refuse("no such rule", 404);
  if (rule.vault !== vault) refuse("no such rule for this vault", 404);
  const ruleId = record(input).ruleId;
  if (typeof ruleId !== "number" || !Number.isInteger(ruleId) || ruleId < 0) refuse("ruleId must be the account's context rule id");
  const onChain = await chain.schedule(rule.wallet, ruleId as number);
  const expected = Buffer.from(signer.publicKey).toString("hex");
  const matches =
    onChain !== null &&
    onChain.kind === "repay" &&
    onChain.vault === rule.vault &&
    onChain.maxAmount === rule.maxAmount &&
    onChain.periodSeconds === rule.periodSeconds &&
    onChain.notBefore === seconds(rule.notBefore) &&
    onChain.scheduler.verifier === signer.verifier &&
    onChain.scheduler.publicKey === expected;
  if (!matches) refuse("the account's rule isn't the one asked for here. Nothing was turned on", 422);
  if (await confirmRepayRule(sql, id, ruleId as number)) return show(sql, (await findRepayRule(sql, id))!);
  // The policy holds every limit of a repayment, so whichever ask the account's rule is on under, it's the one the owner signed.
  const live = await liveRepayRule(sql, vault);
  return live && live.ruleId === ruleId ? show(sql, live) : refuse("this rule is already on, removed, or the vault has another one on", 409);
}

/** The account call that removes the live rule, for the owner to sign. One signature revokes it. */
export async function askToRemoveAutomaticRepayment(sql: Database, chain: RepayRuleChain, vault: string) {
  const rule = (await liveRepayRule(sql, vault)) ?? refuse("this vault doesn't repay automatically", 404);
  let built;
  try {
    built = await chain.buildForSigners(removeRule(rule.wallet, rule.ruleId!));
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this now. Try again", 409);
  }
  return { ...(await show(sql, rule)), func: built.func, auth: built.auth };
}

/** Drops the rule once the chain no longer has it. The worker drops it too if it finds it gone. */
export async function confirmAutomaticRepaymentRemoved(sql: Database, chain: RepayRuleChain, vault: string, id: string) {
  const rule = (await findRepayRule(sql, id)) ?? refuse("no such rule", 404);
  if (rule.vault !== vault) refuse("no such rule for this vault", 404);
  if (rule.removedAt) return show(sql, rule);
  if (rule.ruleId !== null && (await chain.schedule(rule.wallet, rule.ruleId)) !== null) refuse("the account still has this rule. Remove it from your account first", 409);
  await markRepayRuleRemoved(sql, id);
  return show(sql, (await findRepayRule(sql, id))!);
}
