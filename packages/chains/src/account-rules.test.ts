import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { addPasskeySigner, addRecoveryRule, decodeRule, passkeyKeyData, type RawContextRule } from "./account-rules.ts";
import { ED25519_VERIFIER, WEBAUTHN_VERIFIER } from "./network.ts";

const WALLET = "CDPYD3Z67GTNV3G725G7ITRFJI2TXJDNTL6E5Z2GL3FGY3QNJGSIP743";
const VAULT = "CBRJCGFKT3MGE6NP5B5KXGKVOLGPRA7RMIBXRYNY3VMD7TCTB4UMOP6A";
const PUBLIC_KEY = Uint8Array.from({ length: 65 }, (_, index) => (index === 0 ? 4 : index));
const CREDENTIAL = Uint8Array.from([7, 8, 9, 10]);
const RECOVERY = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3));

const rule = (fields: Partial<RawContextRule>): RawContextRule => ({ id: 0, name: "Default", context_type: ["Default"], valid_until: null, signers: [], policies: [], ...fields });

test("the default rule's passkey is read as its public key and credential id", () => {
  // #given the rule the account was made with, holding one passkey through the WebAuthn verifier
  const raw = rule({ signers: [["External", WEBAUTHN_VERIFIER, Buffer.from(passkeyKeyData(PUBLIC_KEY, CREDENTIAL))]] });

  // #when it's decoded
  const decoded = decodeRule(raw);

  // #then the signer splits into the key and the id, each base64url
  assert.deepEqual(decoded, {
    id: 0,
    name: "Default",
    context: { kind: "default" },
    validUntil: null,
    signers: [{ kind: "passkey", publicKey: Buffer.from(PUBLIC_KEY).toString("base64url"), credentialId: Buffer.from(CREDENTIAL).toString("base64url") }],
    policies: [],
  });
});

test("a recovery rule reads as calls to the account, signed by an Ed25519 key shown as a G address", () => {
  // #given a rule scoped to the account, whose signer is an Ed25519 key through its verifier
  const raw = rule({ id: 1, name: "Recovery", context_type: ["CallContract", WALLET], signers: [["External", ED25519_VERIFIER, Buffer.from(RECOVERY.rawPublicKey())]] });

  // #then the context names the account and the signer is the key's public address
  const { context, signers } = decodeRule(raw);
  assert.deepEqual({ context, signers }, { context: { kind: "call", contract: WALLET }, signers: [{ kind: "ed25519", publicKey: RECOVERY.publicKey() }] });
});

test("a signer through a verifier Veltrin doesn't know stays unnamed, with its verifier", () => {
  // #given a signer through some other verifier contract
  const raw = rule({ context_type: ["CallContract", VAULT], signers: [["External", VAULT, Buffer.alloc(40, 1)], ["Delegated", RECOVERY.publicKey()]], valid_until: 6_500_000 });

  // #then it's kept as other, a Stellar account signer is named, and the rule's end is kept
  const { signers, validUntil } = decodeRule(raw);
  assert.deepEqual({ signers, validUntil }, { signers: [{ kind: "other", verifier: VAULT }, { kind: "account", address: RECOVERY.publicKey() }], validUntil: 6_500_000 });
});

test("the recovery rule call scopes the key to the account itself, with no end and no policies", () => {
  // #when the call is built
  const { contract, method, args } = addRecoveryRule(WALLET, RECOVERY.publicKey());

  // #then it adds a CallContract rule on the account with the key as its one signer
  assert.deepEqual(
    { contract, method, args: args?.map((value) => scValToNative(value)) },
    { contract: WALLET, method: "add_context_rule", args: [["CallContract", WALLET], "Recovery", null, [["External", ED25519_VERIFIER, Uint8Array.from(RECOVERY.rawPublicKey())]], {}] },
  );
});

test("a new passkey joins the default rule as its key data, key then credential id", () => {
  // #when the call is built
  const { method, args } = addPasskeySigner(WALLET, PUBLIC_KEY, CREDENTIAL);

  // #then it's add_signer on rule 0 with the passkey through the WebAuthn verifier
  assert.deepEqual({ method, args: args?.map((value) => scValToNative(value)) }, { method: "add_signer", args: [0, ["External", WEBAUTHN_VERIFIER, Uint8Array.from([...PUBLIC_KEY, ...CREDENTIAL])]] });
});

test("a public key that isn't an uncompressed P-256 key is refused", () => {
  // #given a 33-byte compressed key
  const compressed = Uint8Array.from({ length: 33 }, () => 2);

  // #then building the key data throws
  assert.throws(() => passkeyKeyData(compressed, CREDENTIAL), /uncompressed P-256/);
});
