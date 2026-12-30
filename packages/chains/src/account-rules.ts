/**
 * A passkey smart account's context rules as the chain holds them, and the account calls the web app
 * makes on its rules. A rule with no policy needs every one of its signers, so each passkey gets a rule
 * of its own and signs alone under it. The recovery rule's one signer is an Ed25519 key, scoped to
 * calls to the account itself. stellar-accounts v0.8.0 numbers rules in order and never reuses a
 * number, so every rule it holds is below the next number in its instance storage.
 */
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, WEBAUTHN_VERIFIER } from "./network.ts";
import { arg, type Call } from "./call.ts";
import { contractStorage, persistentKeys, read } from "./stellar.ts";

export const RECOVERY_RULE_NAME = "Recovery";
export const PASSKEY_RULE_NAME = "Passkey";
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
  /** The account's id for each signer, in the signers' order. */
  signerIds: number[];
  policies: string[];
}

/** `get_context_rule`'s answer as scValToNative gives it. */
export interface RawContextRule {
  id: number;
  name: string;
  context_type: [string, ...unknown[]];
  valid_until?: number | null;
  signers: [string, ...unknown[]][];
  signer_ids: number[];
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
    signerIds: raw.signer_ids,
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

/** How a passkey stands on an account: alone on a rule, so it can sign, sharing one, so it can't sign alone, or on none. */
export type PasskeyStanding = { kind: "alone"; rule: number; publicKey: string } | { kind: "shared"; rule: number } | { kind: "none" };

type SigningRule = Pick<ContextRule, "id" | "context" | "validUntil" | "signers" | "policies">;

/** Whether the rule covers everything the account does, for good, with no policy to answer to. */
const coversAll = ({ context, validUntil, policies }: SigningRule): boolean => context.kind === "default" && validUntil === null && policies.length === 0;

export function passkeyStanding(rules: readonly SigningRule[], credentialId: string): PasskeyStanding {
  let standing: PasskeyStanding = { kind: "none" };
  for (const rule of rules.filter(coversAll)) {
    const signer = rule.signers.find((held) => held.kind === "passkey" && held.credentialId === credentialId);
    if (signer?.kind !== "passkey") continue;
    if (rule.signers.length === 1) return { kind: "alone", rule: rule.id, publicKey: signer.publicKey };
    standing = { kind: "shared", rule: rule.id };
  }
  return standing;
}

/** One passkey on a rule it shares, which leaves every passkey there unable to sign alone. */
export interface SharedPasskey {
  rule: number;
  signerId: number;
  credentialId: string;
  publicKey: string;
  /** Whether it already has a rule of its own, so all that's left is taking it off the shared one. */
  hasOwnRule: boolean;
}

/** The next passkey to separate from a rule it shares, or null once every passkey can sign alone. The first on a rule keeps it. */
export function nextSharedPasskey(rules: readonly ContextRule[]): SharedPasskey | null {
  for (const rule of rules.filter(coversAll)) {
    const passkeys = rule.signers.flatMap((signer, index) => (signer.kind === "passkey" ? [{ signer, signerId: rule.signerIds[index] }] : []));
    const extra = passkeys[passkeys.length - 1];
    if (passkeys.length < 2 || extra?.signerId === undefined) continue;
    const { credentialId, publicKey } = extra.signer;
    return { rule: rule.id, signerId: extra.signerId, credentialId, publicKey, hasOwnRule: passkeyStanding(rules, credentialId).kind === "alone" };
  }
  return null;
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

/** The account's call that gives a passkey a rule of its own over everything the account does, so it signs alone. */
export function addPasskeyRule(wallet: string, publicKey: Uint8Array, credentialId: Uint8Array): Call {
  return {
    contract: wallet,
    method: "add_context_rule",
    args: [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Default")]),
      xdr.ScVal.scvString(PASSKEY_RULE_NAME),
      xdr.ScVal.scvVoid(),
      xdr.ScVal.scvVec([external(WEBAUTHN_VERIFIER, passkeyKeyData(publicKey, credentialId))]),
      xdr.ScVal.scvMap([]),
    ],
  };
}

/** The account's call that takes one signer off one of its rules. */
export function removeSigner(wallet: string, rule: number, signerId: number): Call {
  return { contract: wallet, method: "remove_signer", args: [arg.u32(rule), arg.u32(signerId)] };
}
