import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Account, Address, hash, Keypair, Operation, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { accountBirthProblem, birthProblem, createdBy, KIT_DEPLOYER } from "./account-birth.ts";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, VAULT_POLICY, WEBAUTHN_VERIFIER } from "./network.ts";

const credentialId = randomBytes(16);
const passkeyKey = Buffer.concat([Buffer.from([0x04]), randomBytes(64), credentialId]);
const external = (verifier: string, key: Buffer) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(verifier).toScVal(), xdr.ScVal.scvBytes(key)]);

interface Birth {
  deployer?: string;
  wasm?: string;
  salt?: Uint8Array;
  signers?: xdr.ScVal[];
  policies?: xdr.ScMapEntry[];
}

function creation({ deployer = KIT_DEPLOYER, wasm = SMART_ACCOUNT_WASM, salt = hash(credentialId), signers = [external(WEBAUTHN_VERIFIER, passkeyKey)], policies = [] }: Birth = {}): xdr.CreateContractArgsV2 {
  const { body } = Operation.createCustomContract({
    address: new Address(deployer),
    wasmHash: Buffer.from(wasm, "hex"),
    salt,
    constructorArgs: [xdr.ScVal.scvVec(signers), xdr.ScVal.scvMap(policies)],
  });
  if (body.type !== "invokeHostFunction" || body.invokeHostFunctionOp.hostFunction.type !== "hostFunctionTypeCreateContractV2") throw new Error("not a deployment");
  return body.invokeHostFunctionOp.hostFunction.createContractV2;
}

function envelopeCreating(create: xdr.CreateContractArgsV2): string {
  const source = new Account(Keypair.random().publicKey(), "1");
  return new TransactionBuilder(source, { fee: "100", networkPassphrase: STELLAR.passphrase })
    .addOperation(Operation.invokeHostFunction({ func: xdr.HostFunction.hostFunctionTypeCreateContractV2(create), auth: [] }))
    .setTimeout(30)
    .build()
    .toEnvelope()
    .toXdr("base64");
}

test("the kit's deployer is the address derived from its published seed", () => {
  // #then it's the shared deployer seen on chain creating passkey accounts
  assert.equal(KIT_DEPLOYER, "GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N");
});

test("an account made the way /start makes it has nothing wrong with its birth", () => {
  // #given the kit's deployment: its deployer, the account code, one passkey, no policies, the credential id's hash as salt
  // #then nothing is wrong with it
  assert.equal(accountBirthProblem(creation()), null);
});

test("an account born with a second signer beside the passkey is refused", () => {
  // #given the passkey and someone's Ed25519 key in the constructor
  const create = creation({ signers: [external(WEBAUTHN_VERIFIER, passkeyKey), external(ED25519_VERIFIER, randomBytes(32))] });

  // #then the extra signer is named
  assert.equal(accountBirthProblem(create), "its constructor holds 2 signers, not the one passkey /start puts there");
});

test("an account born with a policy is refused", () => {
  // #given a constructor that installs a policy on the default rule
  const create = creation({ policies: [new xdr.ScMapEntry({ key: new Address(VAULT_POLICY).toScVal(), val: xdr.ScVal.scvVoid() })] });

  // #then the policy is named
  assert.equal(accountBirthProblem(create), "its constructor installs a policy, which /start never does");
});

test("an account deployed by any deployer but the kit's is refused", () => {
  // #given the same deployment from another address
  // #then the deployer is named
  assert.equal(accountBirthProblem(creation({ deployer: Keypair.random().publicKey() })), "it isn't deployed by smart-account-kit's deployer");
});

test("an account at an address its passkey doesn't derive is refused", () => {
  // #given a salt that isn't the hash of the passkey's credential id
  // #then the address is named
  assert.equal(accountBirthProblem(creation({ salt: randomBytes(32) })), "its address isn't the one its passkey's credential id derives");
});

test("an account running other code is refused", () => {
  // #given the deployment of some other wasm
  // #then the code is named
  assert.equal(accountBirthProblem(creation({ wasm: "ab".repeat(32) })), "it doesn't run the smart account code Veltrin supports");
});

test("a signer checked by a verifier other than WebAuthn's is refused", () => {
  // #given the passkey's key data behind the Ed25519 verifier
  // #then the verifier is named
  assert.equal(accountBirthProblem(creation({ signers: [external(ED25519_VERIFIER, passkeyKey)] })), "its signer isn't checked by the WebAuthn verifier");
});

test("the transaction that created an account shows a clean birth", () => {
  // #given the envelope of the kit's deployment
  const create = creation();

  // #then reading it for the account it created finds nothing wrong
  assert.equal(birthProblem(envelopeCreating(create), createdBy(create)!), null);
});

test("a transaction that created some other contract isn't taken as the account's birth", () => {
  // #given the envelope of a deployment at another salt
  const elsewhere = creation({ salt: randomBytes(32) });

  // #then reading it for the passkey's account finds no creation
  assert.equal(birthProblem(envelopeCreating(elsewhere), createdBy(creation())!), "that transaction didn't create this account");
});

test("an account whose signer at birth is the passkey that made it checks out against that passkey's key", () => {
  // #given the kit's deployment and the public key of the passkey it was made for
  const create = creation();

  // #then reading it with that key finds nothing wrong
  assert.equal(birthProblem(envelopeCreating(create), createdBy(create)!, passkeyKey.subarray(0, 65)), null);
});

test("an account born with someone else's key beside this passkey's credential id is refused against the real key", () => {
  // #given a deployment at this credential id's address whose signer is another P-256 key
  const create = creation({ signers: [external(WEBAUTHN_VERIFIER, Buffer.concat([Buffer.from([0x04]), randomBytes(64), credentialId]))] });

  // #then reading it with this passkey's key names the signer
  assert.equal(birthProblem(envelopeCreating(create), createdBy(create)!, passkeyKey.subarray(0, 65)), "its signer at birth isn't the passkey that made it");
});
