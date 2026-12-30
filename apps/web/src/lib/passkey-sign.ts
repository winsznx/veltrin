/**
 * Signing for a passkey smart account (stellar-accounts v0.8.0) through the WebAuthn verifier, in the
 * format smart-account-kit uses. The account checks a `preimage-v1` digest of the entry, its rule ids
 * and itself, which the kit computes. The passkey signs that digest as its WebAuthn challenge, and the
 * account reads the signature as its `AuthPayload`: the rule ids, and the signer with its signature.
 * Nothing here talks to a browser or a network, so it runs the same under test.
 */
import { Address, hash, StrKey, xdr } from "@stellar/stellar-sdk";
import { computeEntryAuthDigest } from "smart-account-kit";
import { contractAddress } from "../../../../packages/chains/src/addresses.ts";
import { STELLAR, WEBAUTHN_VERIFIER } from "../../../../packages/chains/src/network.ts";

/** A passkey on the account, as its rule holds it. Both are base64url. */
export interface Passkey {
  credentialId: string;
  /** The uncompressed P-256 public key, 65 bytes. */
  publicKey: string;
}

/** What a WebAuthn assertion returns for one challenge. */
export interface Assertion {
  authenticatorData: Uint8Array;
  clientDataJSON: Uint8Array;
  /** The ECDSA signature, DER-encoded, as authenticators return it. */
  signature: Uint8Array;
}

/** secp256r1's group order. Stellar accepts only the lower of the two equivalent s values. */
const CURVE_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const SCALAR_BYTES = 32;

export const fromBase64Url = (value: string): Uint8Array => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
export const toBase64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const scalarBytes = (value: bigint): Uint8Array => Uint8Array.from(value.toString(16).padStart(SCALAR_BYTES * 2, "0").match(/../g) ?? [], (pair) => parseInt(pair, 16));

function concat(...parts: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

/** A DER ECDSA signature as the 64 bytes r and s, with s in its low form. */
export function compactSignature(der: Uint8Array): Uint8Array {
  const malformed = (why: string) => new Error(`the passkey's signature isn't valid DER: ${why}`);
  if (der[0] !== 0x30 || der[1] !== der.length - 2) throw malformed("bad sequence");
  if (der[2] !== 0x02) throw malformed("no r");
  const rLength = der[3] ?? 0;
  const r = der.subarray(4, 4 + rLength);
  const sAt = 4 + rLength;
  if (der[sAt] !== 0x02) throw malformed("no s");
  const s = der.subarray(sAt + 2, sAt + 2 + (der[sAt + 1] ?? 0));
  if (sAt + 2 + s.length !== der.length || r.length === 0 || s.length === 0 || r.length > 33 || s.length > 33) throw malformed("bad lengths");
  const rValue = BigInt(`0x${toHex(r)}`);
  const sValue = BigInt(`0x${toHex(s)}`);
  if (rValue < 1n || rValue >= CURVE_ORDER || sValue < 1n || sValue >= CURVE_ORDER) throw malformed("out of range");
  return concat(scalarBytes(rValue), scalarBytes(sValue > CURVE_ORDER / 2n ? CURVE_ORDER - sValue : sValue));
}

const arrayBufferOf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

function challengeOf(clientDataJSON: Uint8Array): string | null {
  let client: unknown;
  try {
    client = JSON.parse(new TextDecoder().decode(clientDataJSON));
  } catch {
    return null;
  }
  if (typeof client !== "object" || client === null || !("type" in client) || !("challenge" in client)) return null;
  return client.type === "webauthn.get" && typeof client.challenge === "string" ? client.challenge : null;
}

/**
 * Whether `assertion` is a WebAuthn sign-in answer to `challenge`, signed by `publicKey`, the 65-byte
 * P-256 key an account holds for a passkey. A sign-in proves the passkey on this device is the one the
 * account names, so an account someone set up with their own key beside this passkey's id is refused.
 */
export async function assertionSignedBy({ authenticatorData, clientDataJSON, signature }: Assertion, publicKey: Uint8Array, challenge: Uint8Array): Promise<boolean> {
  if (challengeOf(clientDataJSON) !== toBase64Url(challenge)) return false;
  let compact: Uint8Array;
  let key: CryptoKey;
  try {
    compact = compactSignature(signature);
    key = await crypto.subtle.importKey("raw", arrayBufferOf(publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch {
    return false;
  }
  const clientHash = new Uint8Array(await crypto.subtle.digest("SHA-256", arrayBufferOf(clientDataJSON)));
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, arrayBufferOf(compact), arrayBufferOf(concat(authenticatorData, clientHash)));
}

/** The account's `Signer::External(WebAuthn verifier, public key then credential id)` for a passkey. */
export function passkeySignerArg({ credentialId, publicKey }: Passkey): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(WEBAUTHN_VERIFIER).toScVal(), xdr.ScVal.scvBytes(concat(fromBase64Url(publicKey), fromBase64Url(credentialId)))]);
}

/** The WebAuthn verifier's `WebAuthnSigData`, as XDR bytes. Map keys are in sorted order, as the host wants. */
export function webAuthnSignature({ authenticatorData, clientDataJSON, signature }: Assertion): Uint8Array {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("authenticator_data"), val: xdr.ScVal.scvBytes(authenticatorData) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("client_data"), val: xdr.ScVal.scvBytes(clientDataJSON) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature"), val: xdr.ScVal.scvBytes(compactSignature(signature)) }),
  ]).toXdr();
}

/**
 * One rule id per auth context the entry carries: the account checks every invocation in the entry's
 * tree as its own context, such as a vault's `deposit` and the transfer out of the account inside it.
 */
export function ruleIdsFor(invocation: xdr.SorobanAuthorizedInvocation, ruleId: number): number[] {
  return [ruleId, ...invocation.subInvocations.flatMap((inner) => ruleIdsFor(inner, ruleId))];
}

function credentialsOf({ credentials }: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials | null {
  if (credentials.type === "sorobanCredentialsAddress") return credentials.address;
  if (credentials.type === "sorobanCredentialsAddressV2") return credentials.addressV2;
  return null;
}

function addressCredentials(entry: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials {
  return credentialsOf(entry) ?? fail("this auth entry isn't for an address, so a passkey can't sign it");
}

function fail(message: string): never {
  throw new Error(message);
}

const parse = (entry: string): xdr.SorobanAuthorizationEntry => xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64");

/** The address an auth entry asks to authorize, or null for an entry that runs on the transaction's own authority. */
export function entryAccount(entry: string): string | null {
  const credentials = credentialsOf(parse(entry));
  return credentials && Address.fromScAddress(credentials.address).toString();
}

/** The 32-byte digest the passkey signs as its challenge, for an entry valid until ledger `expiration`. */
export function passkeyChallenge(entry: string, expiration: number, ruleId: number): Uint8Array {
  const ruleIds = ruleIdsFor(parse(entry).rootInvocation, ruleId);
  return Uint8Array.from(computeEntryAuthDigest(STELLAR.passphrase, entry, expiration, ruleIds, "preimage-v1").authDigest);
}

/**
 * The entry signed by `passkey` alone under the account's rule `ruleId`, valid until ledger `expiration`.
 * The rule must name this passkey and no other signer, since a rule with no policy needs all of its
 * signers. `assert` asks the authenticator to sign the challenge it's given.
 */
export async function signWithPasskey(entry: string, passkey: Passkey, ruleId: number, expiration: number, assert: (challenge: Uint8Array) => Promise<Assertion>): Promise<string> {
  const parsed = parse(entry);
  const { address, nonce } = addressCredentials(parsed);
  const ruleIds = ruleIdsFor(parsed.rootInvocation, ruleId);
  const assertion = await assert(passkeyChallenge(entry, expiration, ruleId));
  const payload = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: xdr.ScVal.scvVec(ruleIds.map((id) => xdr.ScVal.scvU32(id))) }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signers"),
      val: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: passkeySignerArg(passkey), val: xdr.ScVal.scvBytes(webAuthnSignature(assertion)) })]),
    }),
  ]);
  const signed = new xdr.SorobanAddressCredentials({ address, nonce, signatureExpirationLedger: expiration, signature: payload });
  const credentials =
    parsed.credentials.type === "sorobanCredentialsAddressV2" ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(signed) : xdr.SorobanCredentials.sorobanCredentialsAddress(signed);
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: parsed.rootInvocation }).toXdr("base64");
}

/**
 * The account smart-account-kit deploys for a passkey: its address follows from the kit's shared
 * deployer and the passkey's credential id, so a passkey on a new device finds its account.
 */
export function accountOfPasskey(credentialId: string, deployer: string): string {
  return contractAddress(deployer, hash(fromBase64Url(credentialId)));
}

/** The DER prefix of a P-256 public key in SubjectPublicKeyInfo form, before its 65 key bytes. */
const P256_SPKI_PREFIX = "3059301306072a8648ce3d020106082a8648ce3d030107034200";
const P256_KEY_BYTES = 65;

/** A new passkey's public key, from the SubjectPublicKeyInfo WebAuthn gives, as the 65 bytes the account stores, base64url. */
export function passkeyPublicKey(spki: Uint8Array): string {
  const prefix = spki.subarray(0, spki.length - P256_KEY_BYTES);
  const key = spki.subarray(spki.length - P256_KEY_BYTES);
  if (toHex(prefix) !== P256_SPKI_PREFIX || key[0] !== 0x04) fail("this passkey's key isn't P-256, which the account's WebAuthn verifier needs");
  return toBase64Url(key);
}

/** The id of the rule an `add_context_rule` call added, from the `ContextRule` it returned. */
export function addedRuleId(returned: xdr.ScVal): number {
  const entries = returned.type === "scvMap" ? (returned.map ?? []) : [];
  const id = entries.find(({ key }) => key.type === "scvSymbol" && String(key.sym) === "id")?.val;
  return id?.type === "scvU32" ? id.u32 : fail("the account didn't say which rule it added");
}

/** A passkey Veltrin adds on a new device carries its account's address as its user handle. Any other handle names none. */
export function accountOfUserHandle(handle: Uint8Array | null): string | null {
  if (!handle) return null;
  const text = new TextDecoder().decode(handle);
  return StrKey.isValidContract(text) ? text : null;
}
