/**
 * A passkey smart account's context rules as the chain holds them, and the two account calls the web
 * app makes on its rules: a recovery rule whose one signer is an Ed25519 key, scoped to calls to the
 * account itself, and a new passkey on the account's default rule. stellar-accounts v0.8.0 numbers
 * rules in order and never reuses a number, so every rule it holds is below the next number in its
 * instance storage.
 */
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, WEBAUTHN_VERIFIER } from "./network.ts";
import { arg, type Call } from "./call.ts";
import { contractStorage, persistentKeys, read } from "./stellar.ts";

/** The rule every new account starts with. Its one signer is the passkey the account was made with. */
export const DEFAULT_RULE = 0;
export const RECOVERY_RULE_NAME = "Recovery";
/** A P-256 public key in uncompressed form, as the WebAuthn verifier reads it before the credential id. */
const P256_KEY_BYTES = 65;
const UNCOMPRESSED = 0x04;
const ED25519_KEY_BYTES = 32;
/** The most rule numbers one listing looks at. Past it the listing fails, since a partial one would hide a rule. */
const MAX_RULE_NUMBERS = 2_000;

export type RuleSigner =
  | { kind: "passkey"; credentialId: string; publicKey: string }
  | { kind: "ed25519"; publicKey: string }
  | { kind: "account"; address: string }
  | { kind: "other"; verifier: string };

export type RuleContext = { kind: "default" } | { kind: "call"; contract: string } | { kind: "other" };

export interface ContextRule {
  id: number;
  name: string;
  context: RuleContext;
  /** The last ledger the rule works in, or null for no end. */
  validUntil: number | null;
  signers: RuleSigner[];
  policies: string[];
}

/** `get_context_rule`'s answer as scValToNative gives it. */
export interface RawContextRule {
  id: number;
  name: string;
  context_type: [string, ...unknown[]];
  valid_until?: number | null;
  signers: [string, ...unknown[]][];
  policies: string[];
}

const base64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

function signerOf([kind, first, second]: [string, ...unknown[]]): RuleSigner {
  if (kind === "Delegated" && typeof first === "string") return { kind: "account", address: first };
  if (kind !== "External" || typeof first !== "string" || !(second instanceof Uint8Array)) return { kind: "other", verifier: String(first) };
  if (first === WEBAUTHN_VERIFIER && second.length > P256_KEY_BYTES && second[0] === UNCOMPRESSED)
    return { kind: "passkey", publicKey: base64Url(second.subarray(0, P256_KEY_BYTES)), credentialId: base64Url(second.subarray(P256_KEY_BYTES)) };
  if (first === ED25519_VERIFIER && second.length === ED25519_KEY_BYTES) return { kind: "ed25519", publicKey: StrKey.encodeEd25519PublicKey(Buffer.from(second)) };
  return { kind: "other", verifier: first };
}

export function decodeRule(raw: RawContextRule): ContextRule {
  const [kind, target] = raw.context_type;
  const context: RuleContext = kind === "Default" ? { kind: "default" } : kind === "CallContract" && typeof target === "string" ? { kind: "call", contract: target } : { kind: "other" };
  return {
    id: raw.id,
    name: raw.name,
    context,
    validUntil: raw.valid_until ?? null,
    signers: raw.signers.map(signerOf),
    policies: raw.policies,
  };
}

/** The account's next rule number, from its instance storage. An account with no rules yet has none. */
function nextRuleNumber(storage: Map<unknown, unknown>): number {
  for (const [key, value] of storage) if (Array.isArray(key) && key[0] === "NextId" && typeof value === "number") return value;
  return 0;
}

const ruleKey = (id: number): xdr.ScVal => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("ContextRuleData"), xdr.ScVal.scvU32(id)]);

/** Every rule `wallet` holds now, lowest id first. Throws if the chain shows fewer than the account counts. */
export async function contextRules(reader: string, wallet: string): Promise<ContextRule[]> {
  const [count, storage] = await Promise.all([read<number>(reader, { contract: wallet, method: "get_context_rules_count" }), contractStorage(wallet)]);
  const numbers = nextRuleNumber(storage);
  if (numbers > MAX_RULE_NUMBERS) throw new Error(`${wallet} has numbered ${numbers} rules, more than the ${MAX_RULE_NUMBERS} one listing reads`);
  const ids = Array.from({ length: numbers }, (_, id) => id);
  const held = await persistentKeys(wallet, ids.map(ruleKey));
  const rules = await Promise.all(
    ids.filter((_, index) => held[index]).map(async (id) => decodeRule(await read<RawContextRule>(reader, { contract: wallet, method: "get_context_rule", args: [arg.u32(id)] }))),
  );
  if (rules.length < count) throw new Error(`${wallet} counts ${count} rules and the network shows ${rules.length}`);
  return rules;
}

const external = (verifier: string, key: Uint8Array): xdr.ScVal => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), arg.address(verifier), xdr.ScVal.scvBytes(key)]);

/** The account's call that adds a rule over calls to the account itself, whose one signer is the Ed25519 key `publicKey`, a G address. */
export function addRecoveryRule(wallet: string, publicKey: string): Call {
  return {
    contract: wallet,
    method: "add_context_rule",
    args: [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), arg.address(wallet)]),
      xdr.ScVal.scvString(RECOVERY_RULE_NAME),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([external(ED25519_VERIFIER, StrKey.decodeEd25519PublicKey(publicKey))]),
      xdr.ScVal.scvMap([]),
    ],
  };
}

/** A passkey's key data on the account: its uncompressed P-256 public key, then its credential id. */
export function passkeyKeyData(publicKey: Uint8Array, credentialId: Uint8Array): Uint8Array {
  if (publicKey.length !== P256_KEY_BYTES || publicKey[0] !== UNCOMPRESSED) throw new Error("a passkey's public key must be an uncompressed P-256 key, 65 bytes starting 0x04");
  if (credentialId.length === 0) throw new Error("a passkey's credential id can't be empty");
  const keyData = new Uint8Array(publicKey.length + credentialId.length);
  keyData.set(publicKey);
  keyData.set(credentialId, publicKey.length);
  return keyData;
}

/** The account's call that adds a passkey to its default rule, beside the one it was made with. */
export function addPasskeySigner(wallet: string, publicKey: Uint8Array, credentialId: Uint8Array): Call {
  return { contract: wallet, method: "add_signer", args: [arg.u32(DEFAULT_RULE), external(WEBAUTHN_VERIFIER, passkeyKeyData(publicKey, credentialId))] };
}
