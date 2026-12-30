import assert from "node:assert/strict";
import { test } from "node:test";
import { repayRequest } from "./repay.ts";

test("clearing the debt asks for a little over it, so no interest is left behind", () => {
  // #given a debt of 8 USDC and plenty of cash
  // #when the owner repays all of it
  // #then the vault is asked for 1% more, and takes only what it owes when it runs
  assert.equal(repayRequest("8", "8.0000000", "20"), "8.08");
});

test("a small debt still leaves a hundredth of a USDC for interest", () => {
  // #given a debt of 0.05 USDC
  // #when the owner repays all of it
  // #then the room is a cent, not 1% of almost nothing
  assert.equal(repayRequest("0.05", "0.05", "20"), "0.06");
});

test("repaying part of the debt asks for exactly what was typed", () => {
  // #given a debt of 8 USDC
  // #when the owner repays 5
  // #then 5 is asked for
  assert.equal(repayRequest("5", "8", "20"), "5");
});

test("with cash for the debt and no more, exactly the debt is asked for", () => {
  // #given 8.01 USDC of cash against a debt of 8
  // #when the owner repays all of it
  // #then the vault isn't asked for cash it doesn't hold
  assert.equal(repayRequest("8", "8", "8.01"), "8");
});

test("the debt as it stood a moment ago still clears it", () => {
  // #given an amount filled in just before the page read a slightly higher debt
  // #when the owner repays it
  // #then it counts as all of the debt
  assert.equal(repayRequest("8", "8.0000056", "20"), "8.0800056");
});
