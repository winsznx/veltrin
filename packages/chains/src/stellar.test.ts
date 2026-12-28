import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Contract, Keypair, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";
import { buildConsent, contractErrorCodes, transactionValidUntil, verifySigned } from "./stellar.ts";

const owner = Keypair.random();
const stranger = Keypair.random();
const VAULT = new Contract("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");

function reviewed(amount: bigint) {
  const transaction = new TransactionBuilder(new Account(owner.publicKey(), "41"), { fee: "100", networkPassphrase: STELLAR.passphrase })
    .addOperation(VAULT.call("pay_out", nativeToScVal(amount, { type: "i128" })))
    .setTimeout(120)
    .build();
  return { transaction, hash: Buffer.from(transaction.hash()).toString("hex") };
}

test("the owner's signature on the reviewed transaction is accepted", () => {
  const { transaction, hash } = reviewed(10n);
  transaction.sign(owner);
  assert.equal(verifySigned(transaction.toXDR(), hash, owner.publicKey()), null);
});

test("a transaction signed by someone else, or not at all, is refused", () => {
  const { transaction, hash } = reviewed(10n);
  assert.equal(verifySigned(transaction.toXDR(), hash, owner.publicKey()), "the vault's owner did not sign it");
  transaction.sign(stranger);
  assert.equal(verifySigned(transaction.toXDR(), hash, owner.publicKey()), "the vault's owner did not sign it");
});

test("an owner-signed transaction that differs from the reviewed one is refused", () => {
  const { hash } = reviewed(10n);
  const { transaction: swapped } = reviewed(11n);
  swapped.sign(owner);
  assert.equal(verifySigned(swapped.toXDR(), hash, owner.publicKey()), "the transaction differs from the one that was reviewed");
});

test("a fee bump around the reviewed transaction is refused", () => {
  const { transaction, hash } = reviewed(10n);
  transaction.sign(owner);
  const bump = TransactionBuilder.buildFeeBumpTransaction(stranger, "200", transaction, STELLAR.passphrase);
  bump.sign(stranger);
  assert.equal(verifySigned(bump.toXDR(), hash, owner.publicKey()), "a fee-bump transaction is not accepted");
});

test("text that is not a transaction is refused", () => {
  assert.equal(verifySigned("not xdr", "00", owner.publicKey()), "the transaction could not be read");
});

const DIGEST = Buffer.alloc(32, 9);
const IN_TEN_MINUTES = new Date(Date.parse("2026-12-24T12:10:00Z"));

test("a schedule consent has sequence number 0, so the network can never accept it", () => {
  // #given a consent built for the owner
  const consent = buildConsent(owner.publicKey(), "veltrin schedule", DIGEST, IN_TEN_MINUTES);

  // #when it is read back
  const parsed = TransactionBuilder.fromXDR(consent.transaction, STELLAR.passphrase);

  // #then its sequence number is one no account can be at
  assert.equal("sequence" in parsed ? parsed.sequence : null, "0");
});

test("the owner's signature on a schedule consent still verifies against its hash", () => {
  // #given a consent the owner signed
  const consent = buildConsent(owner.publicKey(), "veltrin schedule", DIGEST, IN_TEN_MINUTES);
  const transaction = TransactionBuilder.fromXDR(consent.transaction, STELLAR.passphrase);
  transaction.sign(owner);

  // #then it is the reviewed transaction, signed by the owner
  assert.equal(verifySigned(transaction.toXDR(), consent.hash, owner.publicKey()), null);
});

test("a consent rebuilt from its own time bound is the same transaction", () => {
  // #given a consent built a few seconds ago, with a time bound that isn't on a whole second
  const consent = buildConsent(owner.publicKey(), "veltrin schedule", DIGEST, new Date(IN_TEN_MINUTES.getTime() + 750));

  // #when it is built again from the time bound it carries
  const again = buildConsent(owner.publicKey(), "veltrin schedule", DIGEST, transactionValidUntil(consent.transaction)!);

  // #then the hash the owner signed is the one rebuilt
  assert.equal(again.hash, consent.hash);
});

test("a consent's time bound reads back as the moment it was built to end", () => {
  // #given a consent valid until ten past twelve
  const consent = buildConsent(owner.publicKey(), "veltrin schedule", DIGEST, IN_TEN_MINUTES);

  // #then that is when it ends
  assert.equal(transactionValidUntil(consent.transaction)?.toISOString(), IN_TEN_MINUTES.toISOString());
});

test("text that is not a transaction has no time bound", () => {
  assert.equal(transactionValidUntil("not xdr"), null);
});

const diagnostic = (topics: xdr.ScVal[], data: xdr.ScVal): xdr.DiagnosticEvent =>
  new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: null,
      type: xdr.ContractEventType.diagnostic,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
    }),
  });
const contractError = (code: number): xdr.ScVal => xdr.ScVal.scvError(xdr.ScError.sceContract(code));

test("a policy's error inside a smart account's refusal is read from the simulation's diagnostics", () => {
  // #given the diagnostics of a refused call: the policy's error, raised again in a nested value, then the host's auth error
  const events = [
    diagnostic([xdr.ScVal.scvSymbol("error"), contractError(4118)], xdr.ScVal.scvString("escalating error")),
    diagnostic([xdr.ScVal.scvSymbol("error")], xdr.ScVal.scvVec([contractError(4118), xdr.ScVal.scvSymbol("enforce")])),
    diagnostic([xdr.ScVal.scvSymbol("error"), xdr.ScVal.scvError(xdr.ScError.sceAuth(xdr.ScErrorCode.scecInvalidAction))], xdr.ScVal.scvVoid()),
  ];

  // #when its contract errors are read
  const codes = contractErrorCodes(events);

  // #then the policy's code is found once, and the host's auth error isn't a contract error
  assert.deepEqual(codes, [4118]);
});
