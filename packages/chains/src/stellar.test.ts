import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Account, Address, Contract, Keypair, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";
import { buildConsent, contractCode, contractErrorCodes, contractWasm, effectOf, EXTERNAL_CODE, server, submit, SubmissionRejected, transactionValidUntil, Unconfirmed, verifySigned } from "./stellar.ts";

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

/** `submit` against an RPC that answers the send and each look-up with these in turn, the last one for good. An Error is thrown. */
async function submitted(send: unknown, lookUps: unknown[], waitMs = 5_000) {
  const { transaction, hash } = reviewed(10n);
  const answer = (value: unknown) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value));
  const landed = { status: "SUCCESS", ledger: 7, resultXdr: { feeCharged: 100n }, envelopeXdr: transaction.toEnvelope() };
  let asked = 0;
  const sending = mock.method(server, "sendTransaction", () => answer(send));
  const looking = mock.method(server, "getTransaction", () => {
    const next = lookUps[Math.min(asked++, lookUps.length - 1)];
    return answer(next === "landed" ? landed : next);
  });
  try {
    const receipt = await submit(transaction, waitMs);
    return { sameHash: receipt.hash === hash, ledger: receipt.ledger };
  } finally {
    sending.mock.restore();
    looking.mock.restore();
  }
}
const unavailable = () => new Error("Request failed with status code 503");
const NOT_FOUND = { status: "NOT_FOUND" };

test("a look-up that fails after the network took a transaction doesn't end the wait for it", async () => {
  // #given an accepted transaction whose first look-up answers 503
  // #when it's submitted
  const receipt = await submitted({ status: "PENDING" }, [unavailable(), "landed"]);

  // #then its landing is still found
  assert.deepEqual(receipt, { sameHash: true, ledger: 7 });
});

test("a send that times out is still looked up, since the network may have taken it", async () => {
  // #given an RPC that never answered the send
  // #when it's submitted
  const receipt = await submitted(Object.assign(new Error("timeout of 15000ms exceeded"), { code: "ECONNABORTED" }), [NOT_FOUND, "landed"]);

  // #then its landing is found
  assert.deepEqual(receipt, { sameHash: true, ledger: 7 });
});

test("a transaction the network already holds is waited for, not reported as refused", async () => {
  // #given an RPC that calls the send a duplicate
  // #when it's submitted
  const receipt = await submitted({ status: "DUPLICATE" }, ["landed"]);

  // #then its landing is found
  assert.equal(receipt.ledger, 7);
});

test("a transaction no look-up ever answered for ends unconfirmed", async () => {
  // #given an RPC that fails every look-up
  // #when the wait runs out
  const waiting = submitted({ status: "PENDING" }, [unavailable()], 50);

  // #then nobody is told it wasn't sent
  await assert.rejects(waiting, Unconfirmed);
});

test("a transaction the network answers it won't take is rejected at once", async () => {
  // #given an RPC that refuses the send
  // #when it's submitted
  const refused = submitted({ status: "TRY_AGAIN_LATER" }, [NOT_FOUND]);

  // #then that's final
  await assert.rejects(refused, SubmissionRejected);
});

const WASM_HASH = "c5".repeat(32);

/** Runs `check` against an RPC whose contract instance has `executable`, and whose external references resolve to WASM_HASH. */
async function whileRunning<T>(executable: unknown, check: () => Promise<T>): Promise<T> {
  const mocked = [
    mock.method(server, "getContractInstance", async () => ({ executable })),
    mock.method(server, "getExternalRefWasmHash", async () => WASM_HASH),
    mock.method(server, "getContractWasmByHash", async () => new Uint8Array([0])),
  ];
  try {
    return await check();
  } finally {
    mocked.forEach((each) => each.mock.restore());
  }
}

test("a contract that borrows its code through an external reference is never named by the wasm behind it", async () => {
  // #given a contract whose executable points at an entry another contract can change
  // #when its code is read
  const code = await whileRunning({ type: "contractExecutableExternalRef", externalRef: {} }, () => contractCode("C"));

  // #then it's called a reference, which matches no code Veltrin knows
  assert.equal(code, EXTERNAL_CODE);
});

test("a wasm hash is refused for a contract that borrows its code", async () => {
  // #given the same contract
  // #when its wasm hash is asked for
  const reading = whileRunning({ type: "contractExecutableExternalRef", externalRef: {} }, () => contractWasm("C"));

  // #then there's none to give
  await assert.rejects(reading, /runs no wasm of its own/);
});

test("a contract with wasm of its own is named by that wasm's hash", async () => {
  // #given a contract that runs uploaded wasm
  // #when its code is read
  const code = await whileRunning(xdr.ContractExecutable.contractExecutableWasm(Buffer.from(WASM_HASH, "hex")), () => contractCode("C"));

  // #then it's the hash
  assert.equal(code, WASM_HASH);
});

const entryOf = (address: string, key: xdr.ScVal, durability: xdr.ContractDataDurability) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(address).toScAddress(), key, durability }));
const nonceOf = (address: string) => entryOf(address, xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce: 5n })), xdr.ContractDataDurability.temporary);

test("a call that writes its vault and the owner's nonce changes something, on the owner's authority", () => {
  // #given what a set_rule writes
  const vault = entryOf(VAULT.contractId(), xdr.ScVal.scvLedgerKeyContractInstance(), xdr.ContractDataDurability.persistent);

  // #then the owner authorized it and it changes something
  assert.deepEqual(effectOf([vault, nonceOf(owner.publicKey())]), { authorizedBy: [owner.publicKey()], changes: true });
});

test("a call that writes nothing but a nonce changes nothing", () => {
  // #given a call that only used up an auth entry
  // #then it changes nothing
  assert.deepEqual(effectOf([nonceOf(owner.publicKey())]), { authorizedBy: [owner.publicKey()], changes: false });
});
