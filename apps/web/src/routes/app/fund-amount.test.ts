import assert from "node:assert/strict";
import { test } from "node:test";
import { readAmount } from "./fund-amount.ts";

test("everything there is can be moved, commas and all", () => {
  // #given the exact balance, typed with a comma
  // #then it's read as the plain number
  assert.deepEqual(readAmount("1,250.5000001", "1250.5000001", "XLM"), { value: "1250.5000001" });
});

test("one unit more than there is gets refused with what's available", () => {
  // #then the message names the balance
  assert.deepEqual(readAmount("10.0000001", "10", "USDC"), { error: "That's more than the 10.00 USDC available." });
});

for (const [what, typed] of [["nothing", " "], ["zero", "0.0000000"], ["eight decimals", "1.00000001"], ["a negative amount", "-1"]] as const)
  test(`the amount field refuses ${what}`, () => {
    // #then there's an error even with no limit known
    assert.ok("error" in readAmount(typed, null, "XLM"));
  });
