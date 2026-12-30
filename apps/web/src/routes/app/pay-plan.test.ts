import assert from "node:assert/strict";
import { test } from "node:test";
import type { Plan, PriceCheck } from "../../lib/api.ts";
import { decimal, floorAt, maxGap, planDetail, units } from "./pay-plan.ts";

const PLAN: Plan = {
  kind: "cash", feasible: true, reasons: [], cashUsed: "5.0000000", borrowed: "0.0000000", cashAfter: "10.0000000", debtBefore: "0", debtAfter: "0",
  healthBefore: null, healthAfter: null, borrowRateYearly: null, estimatedDailyInterest: "0", sold: null, saleCost: null, collateralBefore: "0", collateralAfter: "80.0000000", signatures: 1,
};
const SOLD = { asset: "C", symbol: "XLM", amount: "20.0000000", expected: "4.0000000", minimum: "3.9000000" };

test("amounts go to the vault's units and back without losing any", () => {
  // #then the smallest unit survives
  assert.deepEqual(["0.0000001", "12.5", "1000000"].map((value) => decimal(units(value))), ["0.0000001", "12.5000000", "1000000.0000000"]);
});

test("what's left never reads below zero", () => {
  // #then an overdrawn figure stops there
  assert.deepEqual([floorAt(-1n), floorAt(2n)], [0n, 2n]);
});

test("the widest gap between price feeds counts in either direction", () => {
  // #given one feed 40 above, one 90 below and one with no reading
  const prices = { assets: [{ feeds: [{ gapBps: 40 }, { gapBps: -90 }] }, { feeds: [{ gapBps: null }] }] } as unknown as PriceCheck;
  // #then it's 90
  assert.equal(maxGap(prices), 90);
});

for (const [what, plan, detail] of [
  ["cash", {}, "5.00 from cash, no new debt"],
  ["credit, rounding the debt up", { kind: "credit", borrowed: "5.0010000" }, "Keeps your 10.00 cash and everything you hold, adds 5.01 of debt"],
  ["cash and credit", { kind: "cash_and_credit", borrowed: "2.0000000" }, "5.00 from cash, 2.00 from credit"],
  ["a sale", { kind: "sell", sold: SOLD, saleCost: "0.0500000" }, "Sells 20.00 XLM for about 4.00, costs 0.05 in fees and price impact, keeps 80.00 XLM"],
  ["a sale and a loan", { kind: "sell_and_credit", sold: SOLD, saleCost: null, borrowed: "1.0000000" }, "Sells 20.00 XLM and borrows 1.00, with no oracle price to compare it with right now, plus interest on the loan, keeps 80.00 XLM"],
  ["one that can't be used, with the API's reason", { feasible: false, reasons: ["not enough cash"] }, "Not enough cash"],
] as [string, Partial<Plan>, string][])
  test(`a plan says what it does when it pays from ${what}`, () => {
    // #then the line names the amounts
    assert.equal(planDetail({ ...PLAN, ...plan }), detail);
  });
