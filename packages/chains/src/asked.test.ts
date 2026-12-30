import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { addRecoveryRule } from "./account-rules.ts";
import { invoiceKey, vaultOf } from "./addresses.ts";
import {
  askedOf,
  askedOnVault,
  askedPayOutRule,
  askedProblem,
  askedRepayRule,
  askedRuleRemoval,
  askedVaultCall,
  deploymentOf,
  type Asked,
  type ChosenPayOut,
} from "./asked.ts";
import type { Call } from "./call.ts";
import { ED25519_VERIFIER, STELLAR } from "./network.ts";
import { deployVaultOperation, ownerCall, type OwnerAction } from "./owner.ts";
import { addPayOutRule, addRepayRule, DAY_SECONDS, externalSignerArg, type ExternalSigner } from "./policy.ts";
import { paymentCall } from "./vault.ts";

const OWNER = StrKey.encodeContract(randomBytes(32));
const VAULT = vaultOf(OWNER);
const SCHEDULER: ExternalSigner = { verifier: ED25519_VERIFIER, publicKey: Keypair.random().rawPublicKey() };
const RECIPIENT = "0x9d14a2e4c1b6f0f3a4e5d6c7b8a9f0e1d2c3b4a5";
const XLM = 10_000_000n;

const entryFor = (fn: xdr.SorobanAuthorizedFunction): xdr.SorobanAuthorizationEntry =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: new Address(OWNER).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: [] }),
  });

const callEntry = ({ contract, method, args = [] }: Call): xdr.SorobanAuthorizationEntry =>
  entryFor(
    xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: method, args }),
    ),
  );

const problemFor = (call: Call, asked: Asked): string | null => askedProblem(callEntry(call), [asked]);

test("a vault call built from what the owner chose matches the entry the API built for it", () => {
  // #given a deposit the owner asked for, and the API's entry for the same deposit
  const deposit: OwnerAction = { kind: "deposit", asset: STELLAR.xlm, amount: 25n * XLM };

  // #then it matches
  assert.equal(problemFor(ownerCall(OWNER, VAULT, deposit), askedVaultCall(OWNER, VAULT, deposit)), null);
});

test("an entry for a bigger withdrawal than the owner asked for is refused", () => {
  // #given a 5 XLM withdrawal asked for, and an entry withdrawing 500
  const asked = askedVaultCall(OWNER, VAULT, { kind: "withdraw", asset: STELLAR.xlm, amount: 5n * XLM });
  const sent = ownerCall(OWNER, VAULT, { kind: "withdraw", asset: STELLAR.xlm, amount: 500n * XLM });

  // #then it's refused
  assert.equal(problemFor(sent, asked), `it asks for withdraw on ${VAULT.slice(0, 4)}…${VAULT.slice(-4)}, which isn't what you asked for`);
});

test("a call on a contract that isn't one of the owner's vaults is refused before any entry is read", () => {
  // #given a deposit asked for on some other contract, and that contract's entry
  const elsewhere = StrKey.encodeContract(randomBytes(32));
  const deposit: OwnerAction = { kind: "deposit", asset: STELLAR.xlm, amount: XLM };

  // #then it's refused for not being the owner's vault
  assert.match(problemFor(ownerCall(OWNER, elsewhere, deposit), askedVaultCall(OWNER, elsewhere, deposit)) ?? "", /isn't one of .*'s vaults/);
});

test("the owner's vault deployment matches the entry for it", () => {
  // #given the deployment the page builds and the entry the API built
  const deploy = deploymentOf(deployVaultOperation(OWNER));
  const entry = entryFor(xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(deploymentOf(deployVaultOperation(OWNER))));

  // #then it matches
  assert.equal(askedProblem(entry, [{ kind: "deploy", deploy }]), null);
});

test("a quoted payment matches only on the owner's vault", () => {
  // #given a payment call on the owner's vault
  const payment = paymentCall(VAULT, { method: "pay_out", borrow: 0n, sale: null, payout: { amount: 50_100_000n, maxFee: 100_000n, domain: 6, recipient: RECIPIENT } });

  // #then the same call matches
  assert.equal(problemFor(payment, askedOnVault(OWNER, payment)), null);
});

const repayRule = (cap: bigint, scheduler = SCHEDULER): Call =>
  addRepayRule(OWNER, "Automatic repayment", { vault: VAULT, maxAmount: cap, periodSeconds: DAY_SECONDS, notBefore: 1_767_000_000, scheduler });

test("the repayment rule the API builds matches the cap the owner set", () => {
  // #given a 1 USDC a day cap
  // #then the API's rule with its own name, start and scheduler matches
  assert.equal(problemFor(repayRule(XLM), askedRepayRule(OWNER, VAULT, XLM)), null);
});

test("a repayment rule with a higher cap than the owner set is refused", () => {
  // #given a 1 USDC cap asked for and a 100 USDC rule
  // #then it's refused naming the cap
  assert.equal(problemFor(repayRule(100n * XLM), askedRepayRule(OWNER, VAULT, XLM)), "its daily cap isn't the one you set");
});

test("a repayment rule with a second signer beside the scheduler is refused", () => {
  // #given the API's rule with someone's key added to its signers
  const rule = repayRule(XLM);
  const args = [...(rule.args ?? [])];
  args[3] = xdr.ScVal.scvVec([externalSignerArg(SCHEDULER), externalSignerArg({ verifier: ED25519_VERIFIER, publicKey: Keypair.random().rawPublicKey() })]);

  // #then it's refused
  assert.notEqual(problemFor({ ...rule, args }, askedRepayRule(OWNER, VAULT, XLM)), null);
});

const chosen: ChosenPayOut = { recipient: RECIPIENT, domain: 6, amount: 50_000_000n, mostFee: 5_000_000n, everyDays: 7, startsAt: 1_767_225_600 };

const payOutRule = (overrides: Partial<{ recipient: `0x${string}`; maxAmount: bigint; maxFee: bigint; periodSeconds: number }> = {}): Call =>
  addPayOutRule(OWNER, "Scheduled payment", {
    vault: VAULT,
    recipient: overrides.recipient ?? RECIPIENT,
    domain: 6,
    maxAmount: overrides.maxAmount ?? 50_300_000n,
    maxFee: overrides.maxFee ?? 300_000n,
    periodSeconds: overrides.periodSeconds ?? 7 * DAY_SECONDS - 3600,
    notBefore: chosen.startsAt,
    scheduler: SCHEDULER,
  });

test("the payout rule the API builds matches the schedule the owner chose", () => {
  // #given the API's rule: the amount plus a fee allowance, an hour's slack on the period
  // #then it matches
  assert.equal(problemFor(payOutRule(), askedPayOutRule(OWNER, VAULT, chosen)), null);
});

test("a payout rule to another recipient is refused", () => {
  // #given the API's rule paying someone else
  // #then it's refused naming the recipient
  assert.equal(problemFor(payOutRule({ recipient: "0x1111111111111111111111111111111111111111" }), askedPayOutRule(OWNER, VAULT, chosen)), "it pays someone other than the recipient you chose");
});

test("a payout rule that lets each payment send more than the owner chose is refused", () => {
  // #given a rule whose cap less its fee allowance is above the chosen amount
  // #then it's refused naming the amount
  assert.equal(
    problemFor(payOutRule({ maxAmount: 90_300_000n }), askedPayOutRule(OWNER, VAULT, chosen)),
    "the amount it lets each payment send isn't the amount you chose",
  );
});

test("a payout rule that lets Circle keep more than the owner set is refused", () => {
  // #given a rule that allows a 1,000,000 USDC fee on top of the right amount
  const maxFee = 10_000_000_000_000n;

  // #then it's refused naming the fee
  assert.equal(problemFor(payOutRule({ maxAmount: chosen.amount + maxFee, maxFee }), askedPayOutRule(OWNER, VAULT, chosen)), "it lets each payment pay Circle more than the most you set");
});

test("a daily payout rule that could pay every second is refused", () => {
  // #given a daily schedule whose rule waits one second between runs
  const daily = { ...chosen, everyDays: 1 };

  // #then it's refused naming the period
  assert.equal(problemFor(payOutRule({ periodSeconds: 1 }), askedPayOutRule(OWNER, VAULT, daily)), "it pays on another period than the one you chose");
});

test("removing the rule the passkey signs under is refused", () => {
  // #given an entry removing rule 3, for a passkey that signs under rule 3
  // #then it's refused before matching
  assert.equal(problemFor({ contract: OWNER, method: "remove_context_rule", args: [xdr.ScVal.scvU32(3)] }, askedRuleRemoval(OWNER, 3, 3)), "it would remove the rule your passkey signs under");
});

test("a recovery rule entry matches the key made in this browser and nothing else", () => {
  // #given the recovery key made here, and an entry adding someone else's key
  const mine = Keypair.random().publicKey();
  const theirs = addRecoveryRule(OWNER, Keypair.random().publicKey());

  // #then it's refused
  assert.notEqual(problemFor(theirs, { kind: "call", call: addRecoveryRule(OWNER, mine) }), null);
});

test("an invoice opened from the page is held against the collection call for that invoice's key", () => {
  // #given an invoice id the person opened, and the API's entry for it
  const invoice = "6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const sent = ownerCall(OWNER, VAULT, { kind: "open_collection", invoice: invoiceKey(invoice) });

  // #then it matches
  assert.equal(problemFor(sent, askedOf(OWNER, { kind: "open_invoice", vault: VAULT, invoice }, 0)), null);
});
