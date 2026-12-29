/**
 * A passkey smart account's rules, read from the chain, and the two changes the web app makes to
 * them: a recovery rule whose one signer is an Ed25519 key the owner keeps, and a new passkey on the
 * default rule, which that recovery key signs for alone. Each change comes back as the account call
 * and the auth entries it signs, to send through the fee relay. Nothing here is kept: the chain is the
 * record of who can sign.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { addPasskeySigner, addRecoveryRule, DEFAULT_RULE, type ContextRule } from "@veltrin/chains/account-rules";
import { SMART_ACCOUNT_WASM, VAULT_POLICY } from "@veltrin/chains/network";
import type { PolicySchedule } from "@veltrin/chains/policy";
import type { Call } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { deploymentsOf } from "@veltrin/store/sponsored";
import { formatUnits } from "@veltrin/domain/units";
import { record, refuse, text } from "./payments.ts";
import type { ForSigners } from "./vaults.ts";

export interface AccountChain {
  /** The sha256 of the code `contract` runs, or null if there's no contract. */
  wasmOf(contract: string): Promise<string | null>;
  rulesOf(account: string): Promise<ContextRule[]>;
  /** What Veltrin's vault policy holds for the account's rule `ruleId`, or null if it holds nothing. */
  limitsOf(account: string, ruleId: number): Promise<PolicySchedule | null>;
  /** `call` as a host function with the auth entries the account must sign. Throws if it would fail. */
  buildForSigners(call: Call): Promise<ForSigners>;
}

const P256_KEY_BYTES = 65;
/** WebAuthn allows credential ids up to 1023 bytes. */
const MAX_CREDENTIAL_BYTES = 1023;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * Where to read how a smart account was born: the transactions Veltrin's fee relay sent to deploy it.
 * The page reads each one from the network and checks the account's birth there, so this only points.
 */
export async function accountBirth(sql: Database, account: string): Promise<{ hashes: string[] }> {
  if (!StrKey.isValidContract(account)) refuse("account must be a smart account's contract address");
  const hashes = await deploymentsOf(sql, account);
  if (hashes.length === 0) refuse("Veltrin's fee relay didn't deploy that account", 404);
  return { hashes };
}

async function smartAccount(chain: AccountChain, account: string): Promise<string> {
  if (!StrKey.isValidContract(account)) refuse("account must be a smart account's contract address");
  const wasm = await chain.wasmOf(account);
  if (wasm === null) refuse("there's no smart account at that address", 404);
  if (wasm !== SMART_ACCOUNT_WASM) refuse("that contract isn't a smart account Veltrin supports", 422);
  return account;
}

/** A rule over calls to the account itself with an Ed25519 signer: what the recovery key signs under. */
const isRecovery = (account: string) => (rule: ContextRule) =>
  rule.context.kind === "call" && rule.context.contract === account && rule.signers.some((signer) => signer.kind === "ed25519");

async function forSigners(chain: AccountChain, account: string, label: string, call: Call) {
  let built: ForSigners;
  try {
    built = await chain.buildForSigners(call);
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this change to the account right now. Try again", 409);
  }
  return { label, signer: account, func: built.func, auth: built.auth };
}

function base64UrlBytes(body: Record<string, unknown>, field: string): Uint8Array {
  const value = text(body, field);
  if (!BASE64URL.test(value)) refuse(`${field} must be base64url`);
  return Uint8Array.from(Buffer.from(value, "base64url"));
}

const STELLAR_DECIMALS = 7;
const isoOf = (seconds: number): string => new Date(seconds * 1000).toISOString();

/** The vault policy's limits for one rule, as the policy contract stores them, in USDC and ISO times. */
function limitsView({ kind, vault, maxAmount, periodSeconds, notBefore, scheduler, payout, lastPaid }: PolicySchedule) {
  return {
    kind,
    vault,
    cap: formatUnits(maxAmount, STELLAR_DECIMALS),
    periodSeconds,
    notBefore: isoOf(notBefore),
    scheduler: { verifier: scheduler.verifier, publicKey: StrKey.encodeEd25519PublicKey(Buffer.from(scheduler.publicKey, "hex")) },
    payout: payout && { recipient: payout.recipient, domain: payout.domain, maxFee: formatUnits(payout.maxFee, STELLAR_DECIMALS) },
    lastPaid: lastPaid === null ? null : isoOf(lastPaid),
  };
}

/** Every rule on the account, and for each rule Veltrin's vault policy guards, the limits the policy holds for it. */
export async function accountRules(chain: AccountChain, account: string) {
  const rules = await chain.rulesOf(await smartAccount(chain, account));
  const limited = await Promise.all(
    rules.map(async (rule) => {
      const limits = rule.policies.includes(VAULT_POLICY) ? await chain.limitsOf(account, rule.id) : null;
      return { ...rule, limits: limits && limitsView(limits) };
    }),
  );
  return { account, rules: limited };
}

/** The account's call that adds its recovery rule, for its passkey to sign. An account keeps one recovery key. */
export async function prepareRecoveryRule(chain: AccountChain, account: string, input: unknown) {
  const publicKey = text(record(input), "publicKey");
  if (!StrKey.isValidEd25519PublicKey(publicKey)) refuse("publicKey must be the recovery key's public address, G...");
  const rules = await chain.rulesOf(await smartAccount(chain, account));
  if (rules.some(isRecovery(account))) refuse("this account already has a recovery key", 409);
  return forSigners(chain, account, "Add your recovery key", addRecoveryRule(account, publicKey));
}

/**
 * The account's call that adds a new passkey to its default rule, beside the one it was made with.
 * The recovery key signs it alone, under the rule `recoveryRule` this returns.
 */
export async function prepareNewPasskey(chain: AccountChain, account: string, input: unknown) {
  const body = record(input);
  const publicKey = base64UrlBytes(body, "publicKey");
  const credentialId = base64UrlBytes(body, "credentialId");
  if (publicKey.length !== P256_KEY_BYTES || publicKey[0] !== 0x04) refuse("publicKey must be the passkey's uncompressed P-256 key, 65 bytes");
  if (credentialId.length === 0 || credentialId.length > MAX_CREDENTIAL_BYTES) refuse("credentialId must be 1 to 1023 bytes");
  const rules = await chain.rulesOf(await smartAccount(chain, account));
  const recovery = rules.find(isRecovery(account)) ?? refuse("this account has no recovery key, so only its passkey can change it", 409);
  const id = Buffer.from(credentialId).toString("base64url");
  const holds = rules.find(({ id: ruleId }) => ruleId === DEFAULT_RULE)?.signers.some((signer) => signer.kind === "passkey" && signer.credentialId === id);
  if (holds) refuse("this passkey already signs for the account", 409);
  return { ...(await forSigners(chain, account, "Add this device's passkey", addPasskeySigner(account, publicKey, credentialId))), recoveryRule: recovery.id };
}
