import assert from "node:assert/strict";
import { test } from "node:test";
import { fallToFloor, healthText } from "./health.ts";

test("the fall to the floor is one less the floor over health", () => {
  // #given health 4 with a floor of 1
  // #when the fall that brings health to the floor is worked out
  const fall = fallToFloor("4", "1");
  // #then the collateral can lose three quarters of its price
  assert.equal(fall, 75);
});

test("a vault already under its floor has no fall left", () => {
  // #given health below the floor
  // #when the fall is worked out
  // #then it is zero, never negative
  assert.equal(fallToFloor("1.1", "1.25"), 0);
});

test("no debt or no floor gives no fall to show", () => {
  // #given no health reading, and a floor of zero
  // #when the fall is worked out
  // #then there is nothing to show for either
  assert.deepEqual([fallToFloor(null, "1.25"), fallToFloor("3", "0")], [null, null]);
});

test("health says it's unknown for a debt with no price, and never calls that no debt", () => {
  // #given a vault that owes 8 USDC and one that owes nothing, both with no health figure
  // #when each is put in words
  const read = ["8", "0"].map((debt) => healthText({ health: null, debt }, "No debt"));

  // #then only the second has no debt
  assert.deepEqual(read, ["Unknown, no XLM price", "No debt"]);
});
