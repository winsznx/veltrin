import assert from "node:assert/strict";
import { test } from "node:test";
import { capProblem, per, repayRulesOnChain } from "./repay-cap.ts";
import type { AccountRule } from "./api.ts";

test("a whole number of USDC is a cap", () => {
  // #given a cap of 25 USDC
  // #when it is checked
  const problem = capProblem("25");
  // #then nothing is wrong with it
  assert.equal(problem, null);
});

test("a cap with seven decimals is a cap", () => {
  // #given the smallest USDC unit on Stellar
  // #when it is checked
  const problem = capProblem("0.0000001");
  // #then nothing is wrong with it
  assert.equal(problem, null);
});

test("an empty cap asks for an amount", () => {
  // #given nothing typed
  // #when it is checked
  const problem = capProblem("  ");
  // #then it asks for the daily amount
  assert.equal(problem, "Enter the most Veltrin may repay in a day.");
});

test("a cap with eight decimals is refused", () => {
  // #given more precision than USDC has on Stellar
  // #when it is checked
  const problem = capProblem("1.00000001");
  // #then it names the decimal limit
  assert.equal(problem, "Use a number with at most 7 decimals, like 25 or 12.5.");
});

test("a zero cap is refused", () => {
  // #given a cap of nothing
  // #when it is checked
  const problem = capProblem("0");
  // #then it must be above zero
  assert.equal(problem, "The cap must be above zero.");
});

test("a cap over a million USDC is refused", () => {
  // #given a cap one unit over the API's limit
  // #when it is checked
  const problem = capProblem("1000000.0000001");
  // #then it names the limit
  assert.equal(problem, "The cap can be at most 1,000,000 USDC.");
});

test("a cap of exactly a million USDC is a cap", () => {
  // #given the API's limit itself
  // #when it is checked
  const problem = capProblem("1000000");
  // #then nothing is wrong with it
  assert.equal(problem, null);
});

test("a negative cap is refused as a malformed number", () => {
  // #given a minus sign
  // #when it is checked
  const problem = capProblem("-5");
  // #then it reads as not a plain number
  assert.equal(problem, "Use a number with at most 7 decimals, like 25 or 12.5.");
});

test("a day-long period reads as a day", () => {
  // #given the vault policy's daily period
  // #when it is put in words
  // #then it reads as a day
  assert.equal(per(86_400), "a day");
});

test("an hour-long period reads as an hour", () => {
  // #given a one-hour period
  // #when it is put in words
  // #then it reads as an hour, not every 1 hours
  assert.equal(per(3600), "an hour");
});

test("a period of whole hours reads in hours", () => {
  // #given six hours
  // #when it is put in words
  // #then it counts the hours
  assert.equal(per(21_600), "every 6 hours");
});

test("a period of odd seconds reads in seconds", () => {
  // #given a period that isn't whole hours
  // #when it is put in words
  // #then it counts the seconds
  assert.equal(per(90), "every 90 seconds");
});

const VAULT = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";
const guarded = (id: number, kind: "repay" | "pay_out", vault = VAULT): AccountRule => ({
  id,
  name: "",
  context: { kind: "call", contract: vault },
  validUntil: null,
  signers: [],
  signerIds: [],
  policies: [],
  limits: { kind, vault, cap: "1", periodSeconds: 86_400, notBefore: "", scheduler: { verifier: "", publicKey: "" }, payout: null, lastPaid: null },
});

test("every repayment rule the chain has for the vault is found, and no other rule", () => {
  // #given two repayment rules, a schedule, and a repayment rule for another vault
  const rules = [guarded(2, "repay"), guarded(3, "pay_out"), guarded(4, "repay"), guarded(5, "repay", "CBRJCGFKT3MGE6NP5B5KXGKVOLGPRA7RMIBXRYNY3VMD7TCTB4UMOP6A")];

  // #then both of this vault's are found
  assert.deepEqual(repayRulesOnChain(rules, VAULT).map(({ id }) => id), [2, 4]);
});
