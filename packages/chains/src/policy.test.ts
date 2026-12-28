import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, VAULT_POLICY } from "./network.ts";
import { addPayOutRule, addRepayRule, nextDue, removeRule } from "./policy.ts";

const WALLET = "CDFGY25AY5VEXDL7HAOFNSHO7VL3BE5IDFQUEPSBFJZOGJZWFF6P62A7";
const VAULT = "CBQNWCZUMKQTEG4NAI2LH6UOJEH73AIKHF5GG6WOGQOFM6X4KOYKEJVX";
const scheduler = { verifier: ED25519_VERIFIER, publicKey: Keypair.random().rawPublicKey() };
const repay = { vault: VAULT, maxAmount: 5_000_000n, periodSeconds: 86_400, notBefore: 1_800_000_000, scheduler };

const policyOf = (args: xdr.ScVal[] | undefined): xdr.ScMapEntry => {
  const policies = args?.[4];
  assert(policies?.type === "scvMap", "the call's policies aren't a map");
  const [entry] = policies.map ?? [];
  assert(entry, "the call installs no policy");
  return entry;
};

test("a repayment rule is scoped to the vault, signed by the scheduler alone, with the policy's Repay schedule", () => {
  // #given
  const call = addRepayRule(WALLET, "Repay from cash", repay);
  // #when
  const [context, name, validUntil, signers] = (call.args ?? []).map((value) => scValToNative(value));
  const policy = policyOf(call.args);
  // #then
  assert.deepEqual(
    [call.contract, call.method, context, name, validUntil, signers.length, scValToNative(policy.key), scValToNative(policy.val)[0]],
    [WALLET, "add_context_rule", ["CallContract", VAULT], "Repay from cash", null, 1, VAULT_POLICY, "Repay"],
  );
});

test("a repayment rule carries its cap, period and start as the policy reads them", () => {
  // #given
  const call = addRepayRule(WALLET, "Repay from cash", repay);
  // #when
  const [, limits] = scValToNative(policyOf(call.args).val) as [string, Record<string, unknown>];
  // #then
  assert.deepEqual([limits.vault, limits.max_amount, limits.period_seconds, limits.not_before], [VAULT, 5_000_000n, 86_400n, 1_800_000_000n]);
});

test("a payment rule names one recipient and chain with its fee cap", () => {
  // #given
  const call = addPayOutRule(WALLET, "Pay Base Sepolia", { ...repay, recipient: "0x1111111111111111111111111111111111111111", domain: 6, maxFee: 200_000n });
  // #when
  const [kind, limits] = scValToNative(policyOf(call.args).val) as [string, Record<string, unknown>];
  // #then
  assert.deepEqual(
    [kind, Buffer.from(limits.recipient as Uint8Array).toString("hex"), limits.domain, limits.max_fee],
    ["PayOut", "1111111111111111111111111111111111111111".padStart(64, "0"), 6, 200_000n],
  );
});

test("a rule name the account would refuse is refused before anything is signed", () => {
  // #given
  const name = "Repay from collected USDC";
  // #when
  const build = () => addRepayRule(WALLET, name, repay);
  // #then
  assert.throws(build, /1 to 20 characters/);
});

test("revoking removes the whole rule", () => {
  // #given
  const ruleId = 3;
  // #when
  const call = removeRule(WALLET, ruleId);
  // #then
  assert.deepEqual([call.method, (call.args ?? []).map((value) => scValToNative(value))], ["remove_context_rule", [3]]);
});

test("a schedule that never ran is due at its start", () => {
  // #given
  const schedule = { notBefore: 1_000, lastPaid: null, periodSeconds: 86_400 };
  // #when
  const due = nextDue(schedule);
  // #then
  assert.equal(due, 1_000);
});

test("a schedule that ran is due a period after its last call", () => {
  // #given
  const schedule = { notBefore: 1_000, lastPaid: 5_000, periodSeconds: 86_400 };
  // #when
  const due = nextDue(schedule);
  // #then
  assert.equal(due, 91_400);
});
