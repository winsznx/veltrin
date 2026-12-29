import assert from "node:assert/strict";
import { test } from "node:test";
import { splitOf } from "./split.ts";

const USDC = 10_000_000n;
const RULE = { repayBps: 5000, reserveBps: 2000, maxRepay: "100.0000000" };

test("a payment splits by the rule's shares while the debt and cap allow", () => {
  // #given a 50/20 rule and more debt than the repay share
  // #when 10 USDC lands
  const split = splitOf(10n * USDC, RULE, 50n * USDC);
  // #then 5 repays, 2 goes to reserve and 3 comes to the owner
  assert.deepEqual([split.repaid, split.reserved, split.released], [5n * USDC, 2n * USDC, 3n * USDC]);
});

test("repayment stops at the cap and the rest comes to the owner", () => {
  // #given a cap of 1 USDC per payment
  // #when 10 USDC lands
  const split = splitOf(10n * USDC, { ...RULE, maxRepay: "1" }, 50n * USDC);
  // #then 1 repays and the other 4 of the repay share come to the owner
  assert.deepEqual([split.repaid, split.released], [USDC, 7n * USDC]);
});

test("repayment stops at the debt", () => {
  // #given 0.5 USDC of debt
  // #when 10 USDC lands
  const split = splitOf(10n * USDC, RULE, USDC / 2n);
  // #then only the debt repays
  assert.equal(split.repaid, USDC / 2n);
});

test("with no debt nothing repays", () => {
  // #given no debt
  // #when 10 USDC lands
  const split = splitOf(10n * USDC, RULE, 0n);
  // #then the repay share comes to the owner
  assert.deepEqual([split.repaid, split.released], [0n, 8n * USDC]);
});

test("shares are cut down to whole units and still add up to what arrived", () => {
  // #given an amount that doesn't divide evenly
  // #when 0.0000003 USDC lands
  const split = splitOf(3n, { repayBps: 3333, reserveBps: 3333, maxRepay: "100" }, USDC);
  // #then repay and reserve round down and the owner gets the remainder
  assert.deepEqual([split.repaid, split.reserved, split.released], [0n, 0n, 3n]);
});
