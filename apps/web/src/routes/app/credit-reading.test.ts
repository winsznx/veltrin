import assert from "node:assert/strict";
import { test } from "node:test";
import type { Position } from "../../lib/api.ts";
import { healthAfterWithdraw, minutes } from "./credit-reading.ts";

const holding = (amount: string, health: string | null): Position => ({ health, collateral: [{ asset: "C", symbol: "XLM", amount, price: null, value: null }] }) as unknown as Position;

test("a price's age switches from seconds to minutes at a minute and a half", () => {
  // #then a missing reading says so
  assert.deepEqual([89, 90, null].map(minutes), ["89 s old", "2 min old", "no reading"]);
});

test("taking out half the XLM halves the health", () => {
  // #given health 3 on 100 XLM
  // #then 50 out leaves 1.5
  assert.equal(healthAfterWithdraw(holding("100", "3"), "50"), 1.5);
});

test("with no debt or no XLM there's no health to foresee", () => {
  // #then neither gives a number
  assert.deepEqual([healthAfterWithdraw(holding("100", null), "1"), healthAfterWithdraw(holding("0", "3"), "1")], [null, null]);
});
