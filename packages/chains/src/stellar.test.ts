import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Contract, Keypair, TransactionBuilder, nativeToScVal } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";
import { verifySigned } from "./stellar.ts";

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
