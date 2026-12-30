import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { addPasskeyRule, addRecoveryRule, decodeRule, nextSharedPasskey, passkeyKeyData, passkeyStanding, removeSigner, type ContextRule, type RawContextRule, type RuleSigner } from "./account-rules.ts";
import { ED25519_VERIFIER, WEBAUTHN_VERIFIER } from "./network.ts";

const WALLET = "CDPYD3Z67GTNV3G725G7ITRFJI2TXJDNTL6E5Z2GL3FGY3QNJGSIP743";
const VAULT = "CBRJCGFKT3MGE6NP5B5KXGKVOLGPRA7RMIBXRYNY3VMD7TCTB4UMOP6A";
const PUBLIC_KEY = Uint8Array.from({ length: 65 }, (_, index) => (index === 0 ? 4 : index));
const CREDENTIAL = Uint8Array.from([7, 8, 9, 10]);
const RECOVERY = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 3));

const rule = (fields: Partial<RawContextRule>): RawContextRule => ({ id: 0, name: "Default", context_type: ["Default"], valid_until: null, signers: [], signer_ids: [], policies: [], ...fields });

test("the default rule's passkey is read as its public key and credential id", () => {
  // #given the rule the account was made with, holding one passkey through the WebAuthn verifier
  const raw = rule({ signers: [["External", WEBAUTHN_VERIFIER, Buffer.from(passkeyKeyData(PUBLIC_KEY, CREDENTIAL))]], signer_ids: [4] });

  // #when it's decoded
  const decoded = decodeRule(raw);

  // #then the signer splits into the key and the id, each base64url
  assert.deepEqual(decoded, {
    id: 0,
    name: "Default",
    context: { kind: "default" },
    validUntil: null,
    signers: [{ kind: "passkey", publicKey: Buffer.from(PUBLIC_KEY).toString("base64url"), credentialId: Buffer.from(CREDENTIAL).toString("base64url") }],
    signerIds: [4],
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

test("a new passkey gets a rule of its own over everything, with no policy and no other signer", () => {
  // #when the call is built
  const { method, args } = addPasskeyRule(WALLET, PUBLIC_KEY, CREDENTIAL);

  // #then it adds a Default rule whose one signer is the passkey, key then credential id, through the WebAuthn verifier
  assert.deepEqual(
    { method, args: args?.map((value) => scValToNative(value)) },
    { method: "add_context_rule", args: [["Default"], "Passkey", null, [["External", WEBAUTHN_VERIFIER, Uint8Array.from([...PUBLIC_KEY, ...CREDENTIAL])]], {}] },
  );
});

test("taking a signer off a rule names the rule and the account's id for the signer", () => {
  // #when the call is built
  const { method, args } = removeSigner(WALLET, 0, 3);

  // #then it's remove_signer with both numbers
  assert.deepEqual({ method, args: args?.map((value) => scValToNative(value)) }, { method: "remove_signer", args: [0, 3] });
});

const passkey = (credentialId: string): RuleSigner => ({ kind: "passkey", credentialId, publicKey: "BKEY" });
const covering = (id: number, signers: RuleSigner[], fields: Partial<ContextRule> = {}): ContextRule => ({ id, name: "", context: { kind: "default" }, validUntil: null, signers, signerIds: signers.map((_, index) => index + 10 * id), policies: [], ...fields });

test("a passkey alone on a rule signs under that rule, whatever its number", () => {
  // #given an account whose second device sits on rule 4
  const rules = [covering(0, [passkey("first")]), covering(4, [passkey("second")])];

  // #then it signs under rule 4
  assert.deepEqual(passkeyStanding(rules, "second"), { kind: "alone", rule: 4, publicKey: "BKEY" });
});

test("a passkey that shares its only rule can't sign alone", () => {
  // #given two passkeys on one rule with no policy
  const rules = [covering(0, [passkey("first"), passkey("second")])];

  // #then neither stands alone
  assert.deepEqual(["first", "second"].map((id) => passkeyStanding(rules, id)), [{ kind: "shared", rule: 0 }, { kind: "shared", rule: 0 }]);
});

test("a rule that ends or answers to a policy isn't one a passkey signs everything under", () => {
  // #given a passkey only on a rule with an end and one with a policy
  const rules = [covering(1, [passkey("first")], { validUntil: 7_000_000 }), covering(2, [passkey("first")], { policies: [VAULT] })];

  // #then it has no standing
  assert.deepEqual(passkeyStanding(rules, "first"), { kind: "none" });
});

test("passkeys that share a rule are separated one at a time, last first, and the first one keeps the rule", () => {
  // #given two passkeys on rule 0, before and after the second gets a rule of its own
  const shared = covering(0, [passkey("first"), passkey("second")]);
  const before = nextSharedPasskey([shared]);
  const after = nextSharedPasskey([shared, covering(2, [passkey("second")])]);

  // #then the second needs a rule first, and then only to come off the shared one
  assert.deepEqual([before, after], [false, true].map((hasOwnRule) => ({ rule: 0, signerId: 1, credentialId: "second", publicKey: "BKEY", hasOwnRule })));
});

test("an account whose passkeys each have a rule needs no separating", () => {
  assert.equal(nextSharedPasskey([covering(0, [passkey("first")]), covering(3, [passkey("second")])]), null);
});

test("a public key that isn't an uncompressed P-256 key is refused", () => {
  // #given a 33-byte compressed key
  const compressed = Uint8Array.from({ length: 33 }, () => 2);

  // #then building the key data throws
  assert.throws(() => passkeyKeyData(compressed, CREDENTIAL), /uncompressed P-256/);
});
