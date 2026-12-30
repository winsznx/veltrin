import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { test } from "node:test";
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import { STELLAR, WEBAUTHN_VERIFIER } from "../../../../packages/chains/src/network.ts";
import {
  accountOfPasskey,
  accountOfUserHandle,
  addedRuleId,
  assertionSignedBy,
  compactSignature,
  entryAccount,
  passkeyChallenge,
  passkeyPublicKey,
  signWithPasskey,
  toBase64Url,
  type Assertion,
  type Passkey,
} from "./passkey-sign.ts";

const ACCOUNT = "CCDXJGOZXN4YICSVGAFVZO6W2NIXL3PCPN62BTOFBVSBLFEU6TT2GD5Z";
/** A rule other than the first, as a passkey added on a second device has. */
const RULE = 3;
const VAULT = "CBRJCGFKT3MGE6NP5B5KXGKVOLGPRA7RMIBXRYNY3VMD7TCTB4UMOP6A";
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

const invocation = (contract: string, method: string, inner: xdr.SorobanAuthorizedInvocation[] = []): xdr.SorobanAuthorizedInvocation =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args: [] }),
    ),
    subInvocations: inner,
  });

/** A deposit's unsigned entry for the account, as a simulation returns it. */
const deposit = (): string =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: new Address(ACCOUNT).toScAddress(), nonce: 42n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: invocation(VAULT, "deposit", [invocation(STELLAR.xlm, "transfer")]),
  }).toXdr("base64");

function p256(): { privateKey: KeyObject; publicKey: Uint8Array } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  return { privateKey, publicKey: Uint8Array.from(spki.subarray(spki.length - 65)) };
}

/** An authenticator that signs its authenticator data and the hash of its client data, as WebAuthn does. */
function authenticator(privateKey: KeyObject, seen: Uint8Array[]) {
  return async (challenge: Uint8Array): Promise<Assertion> => {
    seen.push(challenge);
    const authenticatorData = Uint8Array.from({ length: 37 }, (_, index) => index);
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: toBase64Url(challenge), origin: "https://veltrin.xyz" }));
    const signed = Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]);
    return { authenticatorData, clientDataJSON, signature: Uint8Array.from(sign("sha256", signed, { key: privateKey, dsaEncoding: "der" })) };
  };
}

const entriesOf = (value: xdr.ScVal): xdr.ScMapEntry[] => (value.type === "scvMap" ? (value.map ?? []) : assert.fail(`${value.type} isn't a map`));

const field = (map: xdr.ScVal, key: string): xdr.ScVal => {
  const entry = entriesOf(map).find(({ key: name }) => name.type === "scvSymbol" && String(name.sym) === key);
  assert.ok(entry, `no ${key} in the map`);
  return entry.val;
};

test("a DER signature becomes r and s, 32 bytes each, with s in its low form", () => {
  // #given a P-256 signature whose s is high
  const { privateKey } = p256();
  let der = Uint8Array.from(sign("sha256", Buffer.from("veltrin"), { key: privateKey, dsaEncoding: "der" }));
  const raw = Uint8Array.from(sign("sha256", Buffer.from("veltrin"), { key: privateKey, dsaEncoding: "ieee-p1363" }));
  const s = BigInt(`0x${Buffer.from(raw.subarray(32)).toString("hex")}`);
  if (s <= ORDER / 2n) {
    const high = Buffer.from((ORDER - s).toString(16).padStart(64, "0"), "hex");
    const r = raw.subarray(0, 32);
    const rDer = r[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), r]) : Buffer.from(r);
    const sDer = Buffer.concat([Buffer.from([0]), high]);
    der = Uint8Array.from(Buffer.concat([Buffer.from([0x30, rDer.length + sDer.length + 4, 0x02, rDer.length]), rDer, Buffer.from([0x02, sDer.length]), sDer]));
  }

  // #when it's compacted
  const compact = compactSignature(der);

  // #then it's 64 bytes and its s is at most half the curve's order
  assert.deepEqual({ length: compact.length, low: BigInt(`0x${Buffer.from(compact.subarray(32)).toString("hex")}`) <= ORDER / 2n }, { length: 64, low: true });
});

test("a passkey signs the kit's digest of the entry, and the account reads its rule ids, signer and signature", async () => {
  // #given a passkey on the account and an unsigned deposit
  const { privateKey, publicKey } = p256();
  const passkey: Passkey = { credentialId: toBase64Url(Uint8Array.from([9, 8, 7, 6])), publicKey: toBase64Url(publicKey) };
  const challenges: Uint8Array[] = [];
  const entry = deposit();

  // #when the passkey signs it until ledger 6,500,000
  const signed = xdr.SorobanAuthorizationEntry.fromXdr(await signWithPasskey(entry, passkey, RULE, 6_500_000, authenticator(privateKey, challenges)), "base64");

  // #then the challenge was the digest, and the payload names the rule for the deposit and its transfer
  const credentials = signed.credentials.type === "sorobanCredentialsAddress" ? signed.credentials.address : assert.fail("not address credentials");
  const payload = credentials.signature;
  const [signer] = entriesOf(field(payload, "signers"));
  const keyData = Buffer.concat([publicKey, Buffer.from([9, 8, 7, 6])]);
  assert.deepEqual(
    {
      challenge: Buffer.from(challenges[0]!).toString("hex"),
      expiration: credentials.signatureExpirationLedger,
      nonce: credentials.nonce,
      ruleIds: scValToNative(field(payload, "context_rule_ids")),
      signer: signer?.key.toXdr("base64"),
    },
    {
      challenge: Buffer.from(passkeyChallenge(entry, 6_500_000, RULE)).toString("hex"),
      expiration: 6_500_000,
      nonce: 42n,
      ruleIds: [RULE, RULE],
      signer: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(WEBAUTHN_VERIFIER).toScVal(), xdr.ScVal.scvBytes(keyData)]).toXdr("base64"),
    },
  );
});

test("the signature in the payload verifies against the passkey's public key", async () => {
  // #given a passkey's signature on a deposit
  const { privateKey, publicKey } = p256();
  const passkey: Passkey = { credentialId: toBase64Url(Uint8Array.from([1])), publicKey: toBase64Url(publicKey) };
  const signed = xdr.SorobanAuthorizationEntry.fromXdr(await signWithPasskey(deposit(), passkey, RULE, 6_500_000, authenticator(privateKey, [])), "base64");
  const credentials = signed.credentials.type === "sorobanCredentialsAddress" ? signed.credentials.address : assert.fail("not address credentials");

  // #when the WebAuthn signature data is read back
  const signature = entriesOf(field(credentials.signature, "signers"))[0]?.val ?? assert.fail("no signature");
  const sigData = scValToNative(xdr.ScVal.fromXdr(Uint8Array.from(scValToNative(signature) as Uint8Array))) as Record<"authenticator_data" | "client_data" | "signature", Uint8Array>;
  const message = Buffer.concat([sigData.authenticator_data, createHash("sha256").update(sigData.client_data).digest()]);
  const key = { key: Buffer.concat([Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex"), publicKey]), format: "der" as const, type: "spki" as const };

  // #then its 64 bytes verify as P-256 over the authenticator data and client data hash
  assert.equal(verify("sha256", message, { ...key, dsaEncoding: "ieee-p1363" }, sigData.signature), true);
});

test("a passkey's account follows from the deployer and its credential id, as the passkey gate's account did", () => {
  // #given the credential and deployer of the account the passkey gate made
  const credentialId = "chFHcJwfch86zTlqtfHa0RaUmIrcdDtnhszsnn4N-7M";
  const deployer = "GBJFNSUR43UPMJAORYOA72UKNXH7QKWVB3F3CX3CEIFQUX3XC6XTFJOA";

  // #then the address is the one the kit deployed
  assert.equal(accountOfPasskey(credentialId, deployer), ACCOUNT);
});

test("a user handle names an account only when it is one", () => {
  // #given a handle Veltrin wrote on a new device, and one the kit wrote
  const veltrin = new TextEncoder().encode(ACCOUNT);
  const kit = new TextEncoder().encode("Veltrin account:1767000000000:0.42");

  // #then only the first names an account
  assert.deepEqual([accountOfUserHandle(veltrin), accountOfUserHandle(kit), accountOfUserHandle(null)], [ACCOUNT, null, null]);
});

test("an entry names the account it asks to authorize, and an entry on the transaction's own authority names none", () => {
  // #given the account's deposit entry and an entry on the source account's authority
  const sourceEntry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: invocation(VAULT, "deposit"),
  }).toXdr("base64");

  // #then only the first names an account
  assert.deepEqual([entryAccount(deposit()), entryAccount(sourceEntry)], [ACCOUNT, null]);
});

test("a new passkey's key is read from its SubjectPublicKeyInfo as the 65 bytes the account stores", () => {
  // #given a P-256 key as WebAuthn's getPublicKey gives it
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = Uint8Array.from(publicKey.export({ format: "der", type: "spki" }));

  // #then the key is its last 65 bytes, starting 0x04
  assert.equal(passkeyPublicKey(spki), toBase64Url(spki.subarray(spki.length - 65)));
});

test("a passkey whose key isn't P-256 is refused, since the account's verifier can't check it", () => {
  // #given an Ed25519 key in SubjectPublicKeyInfo form
  const { publicKey } = generateKeyPairSync("ed25519");
  const spki = Uint8Array.from(publicKey.export({ format: "der", type: "spki" }));

  // #then it is refused
  assert.throws(() => passkeyPublicKey(spki), /isn't P-256/);
});

test("the id of the rule add_context_rule added is read from the ContextRule it returned", () => {
  // #given the ContextRule the account returned for its third rule
  const returned = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_type"), val: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Default")]) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("id"), val: xdr.ScVal.scvU32(2) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("name"), val: xdr.ScVal.scvString("Automatic repayment") }),
  ]);

  // #then its id is 2
  assert.equal(addedRuleId(returned), 2);
});

test("a return value that isn't a ContextRule names no rule", () => {
  // #then a call that returned nothing is refused
  assert.throws(() => addedRuleId(xdr.ScVal.scvVoid()), /didn't say which rule/);
});

test("a sign-in answer signed by the passkey's own key checks out against that key", async () => {
  // #given a passkey and its answer to a sign-in challenge
  const { privateKey, publicKey } = p256();
  const challenge = Uint8Array.from({ length: 32 }, (_, index) => index);
  const answer = await authenticator(privateKey, [])(challenge);

  // #then it verifies against the key the account holds for it
  assert.equal(await assertionSignedBy(answer, publicKey, challenge), true);
});

test("a sign-in answer doesn't check out against a key someone else put beside the passkey's id", async () => {
  // #given a passkey's answer and another P-256 key
  const challenge = Uint8Array.from({ length: 32 }, (_, index) => index);
  const answer = await authenticator(p256().privateKey, [])(challenge);

  // #then it doesn't verify against that key
  assert.equal(await assertionSignedBy(answer, p256().publicKey, challenge), false);
});

test("a sign-in answer to some other challenge is refused", async () => {
  // #given a passkey's answer to one challenge
  const { privateKey, publicKey } = p256();
  const answer = await authenticator(privateKey, [])(Uint8Array.from({ length: 32 }, () => 1));

  // #then it doesn't count as the answer to another
  assert.equal(await assertionSignedBy(answer, publicKey, Uint8Array.from({ length: 32 }, () => 2)), false);
});
