import assert from "node:assert/strict";
import { test } from "node:test";
import type { Position } from "../../lib/api.ts";
import { check, draftOf, headline, percentText, toUnits, usdc } from "./rule-draft.ts";

test("a rule's basis points read as the shortest percentage", () => {
  // #then no zeros trail
  assert.deepEqual([5000, 1250, 1205, 5].map(percentText), ["50", "12.5", "12.05", "0.05"]);
});

test("a rule put in the form and read back is the same rule", () => {
  // #given a rule
  const rule = { repayBps: 1205, reserveBps: 2000, maxRepay: "50.5000000" };
  // #when its draft is checked
  const { repayBps, reserveBps, maxRepay, errors } = check(draftOf(rule));
  // #then nothing changed but the zeros
  assert.deepEqual({ repayBps, reserveBps, maxRepay, errors }, { repayBps: 1205, reserveBps: 2000, maxRepay: "50.5", errors: {} });
});

test("repay and reserve can't take more than the whole payment", () => {
  // #given 60 and 50 percent
  // #then the total is refused, though each is fine alone
  assert.deepEqual(check({ repay: "60", reserve: "50", maxRepay: "1" }).errors, { total: "Repay and reserve add up to 110%. Together they can be 100% at most." });
});

test("each field that can't be read gets its own error", () => {
  // #given text, a percentage over 100, and an amount with eight decimals
  // #then all three are named
  assert.deepEqual(Object.keys(check({ repay: "half", reserve: "101", maxRepay: "1.00000001" }).errors), ["repay", "reserve", "maxRepay"]);
});

test("amounts keep their sign through the vault's units", () => {
  // #then a negative one stays negative
  assert.deepEqual([toUnits("-1.5"), toUnits("0.0000001"), usdc(15_000_000n)], [-15_000_000n, 1n, "1.50"]);
});

test("the rule's headline accounts for the whole payment", () => {
  // #given 50 percent to debt and 20 to reserve
  const position = { rule: { repayBps: 5000, reserveBps: 2000, maxRepay: "50" }, paused: false } as Position;
  // #then the rest comes to the owner
  assert.equal(headline(position).title, "50% repays debt, 20% goes to reserve, 30% comes to you.");
});

test("a paused rule says income waits", () => {
  // #given a paused vault with a rule
  const position = { rule: { repayBps: 5000, reserveBps: 2000, maxRepay: "50" }, paused: true } as Position;
  // #then the headline doesn't promise a split
  assert.equal(headline(position).title, "Your rule is paused. Income waits until you resume it.");
});
