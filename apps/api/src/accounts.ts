/**
 * A passkey smart account's rules, read from the chain, and the changes the web app makes to them: a
 * recovery rule whose one signer is an Ed25519 key the owner keeps, a rule of its own for each new
 * passkey, which that recovery key signs for alone, and taking either away again. Each change comes
 * back as the account call and the auth entries it signs, to send through the fee relay. Nothing here
 * is kept: the chain is the record of who can sign.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { addPasskeyRule, addRecoveryRule, nextSharedPasskey, passkeyStanding, removeSigner, type ContextRule } from "@veltrin/chains/account-rules";
import { SMART_ACCOUNT_WASM, VAULT_POLICY } from "@veltrin/chains/network";
import { removeRule, type PolicySchedule } from "@veltrin/chains/policy";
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

/**
 * The account's call that adds a recovery rule, for its passkey to sign. An account keeps one recovery
 * key, except while the owner replaces it: the new one goes on first, and the old one comes off once
 * the new one is saved.
 */
export async function prepareRecoveryRule(chain: AccountChain, account: string, input: unknown) {
  const body = record(input);
  const publicKey = text(body, "publicKey");
  if (!StrKey.isValidEd25519PublicKey(publicKey)) refuse("publicKey must be the recovery key's public address, G...");
  const held = (await chain.rulesOf(await smartAccount(chain, account))).filter(isRecovery(account));
  if (held.length > 0 && body.replace !== true) refuse("this account already has a recovery key", 409);
  if (held.length > 1) refuse("this account already has two recovery keys. Remove the old one first", 409);
  return forSigners(chain, account, "Add your recovery key", addRecoveryRule(account, publicKey));
}

/** The account's call that gives a new passkey a rule of its own, so it signs alone. The recovery key signs the call alone. */
export async function prepareNewPasskey(chain: AccountChain, account: string, input: unknown) {
  const body = record(input);
  const publicKey = base64UrlBytes(body, "publicKey");
  const credentialId = base64UrlBytes(body, "credentialId");
  if (publicKey.length !== P256_KEY_BYTES || publicKey[0] !== 0x04) refuse("publicKey must be the passkey's uncompressed P-256 key, 65 bytes");
  if (credentialId.length === 0 || credentialId.length > MAX_CREDENTIAL_BYTES) refuse("credentialId must be 1 to 1023 bytes");
  const rules = await chain.rulesOf(await smartAccount(chain, account));
  if (!rules.some(isRecovery(account))) refuse("this account has no recovery key, so only its passkey can change it", 409);
  if (passkeyStanding(rules, Buffer.from(credentialId).toString("base64url")).kind === "alone") refuse("this passkey already signs for the account", 409);
  return forSigners(chain, account, "Add this device's passkey", addPasskeyRule(account, publicKey, credentialId));
}

/**
 * The next call that separates passkeys sharing one rule, for the recovery key to sign, or null once
 * each signs alone. A shared passkey first gets a rule of its own, then comes off the shared one, so
 * stopping between the two loses nothing.
 */
export async function prepareSeparation(chain: AccountChain, account: string) {
  const rules = await chain.rulesOf(await smartAccount(chain, account));
  const shared = nextSharedPasskey(rules);
  if (!shared) return { next: null };
  if (!rules.some(isRecovery(account))) refuse("this account has no recovery key, so its passkeys can only be separated by signing together", 409);
  const bytes = (value: string) => Uint8Array.from(Buffer.from(value, "base64url"));
  const next = shared.hasOwnRule
    ? await forSigners(chain, account, "Take the passkey off the shared rule", removeSigner(account, shared.rule, shared.signerId))
    : await forSigners(chain, account, "Give the passkey its own rule", addPasskeyRule(account, bytes(shared.publicKey), bytes(shared.credentialId)));
  return { next };
}

/** The account's call that removes one of its rules, for a passkey that stays to sign. The last passkey that signs alone can't go. */
export async function prepareRuleRemoval(chain: AccountChain, account: string, ruleId: number) {
  const rules = await chain.rulesOf(await smartAccount(chain, account));
  const rule = rules.find(({ id }) => id === ruleId) ?? refuse("the account has no such rule", 404);
  if (isRecovery(account)(rule)) return forSigners(chain, account, "Remove the recovery key", removeRule(account, ruleId));
  const passkey = rule.signers[0];
  if (rule.policies.includes(VAULT_POLICY)) return forSigners(chain, account, "Remove the scheduler key's rule", removeRule(account, ruleId));
  if (passkey?.kind !== "passkey" || passkeyStanding([rule], passkey.credentialId).kind !== "alone") refuse("Veltrin didn't add that rule, so it isn't removed here", 409);
  const others = rules.filter(({ id }) => id !== ruleId);
  const staying = others.some(({ signers }) => signers.some((signer) => signer.kind === "passkey" && passkeyStanding(others, signer.credentialId).kind === "alone"));
  if (!staying) refuse("that's the only passkey that signs for this account. Add another first", 409);
  return forSigners(chain, account, "Remove the passkey", removeRule(account, ruleId));
}
