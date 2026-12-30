import assert from "node:assert/strict";
import { test } from "node:test";
import { creditLine, type AutomaticRepayment } from "./credit-line.ts";

const NOW = Date.parse("2026-12-29T09:00:00Z");
const RULE = { repayBps: 3000, reserveBps: 1000, maxRepay: "50" };

test("the limit is what's owed plus what can still be borrowed", () => {
  // #given a vault that owes 8.0000056 and can borrow 50.89 more
  const position = { debt: "8.0000056", credit: "50.8900000", rule: RULE, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const line = creditLine(position, null, NOW, "UTC");
  // #then the debt rounds up, the limit cuts down, and the share used follows them
  assert.deepEqual([line.borrowed, line.limit, line.used], ["8.01", "58.89", 0.1358]);
});

test("a vault with nothing borrowed says credit is there when needed", () => {
  // #given a vault with no debt
  const position = { debt: "0", credit: "40", rule: null, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const line = creditLine(position, null, NOW, "UTC");
  // #then nothing is used and no repayment is due
  assert.deepEqual([line.used, line.next], [0, "Nothing borrowed. Credit is there when a payment needs it."]);
});

test("a vault with nothing borrowed doesn't promise credit while it's paused", () => {
  // #given a vault with no debt whose price check fails
  const position = { debt: "0", credit: "40", rule: null, paused: false, creditBlockers: ["XLM: the pool's oracle has no price"] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, null, NOW, "UTC");
  // #then it says credit is paused
  assert.equal(next, "Nothing borrowed. New credit is paused for now.");
});

test("a vault with no limit at all shows none used", () => {
  // #given a vault that owes nothing and can borrow nothing
  const position = { debt: "0", credit: "0", rule: null, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const line = creditLine(position, null, NOW, "UTC");
  // #then the share used is zero, not a division by zero
  assert.equal(line.used, 0);
});

test("the vault's rule names the share of the next payment in that repays", () => {
  // #given a vault that repays 30% of each payment in, up to 5 USDC
  const position = { debt: "8", credit: "50", rule: { ...RULE, maxRepay: "5" }, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, null, NOW, "UTC");
  // #then it says so
  assert.equal(next, "The next payment in repays 30% of it, up to 5.00 USDC.");
});

test("a rule with a cap of zero says income repays nothing, as the contract has it", () => {
  // #given a vault whose rule repays 30% of each payment in, up to nothing
  const position = { debt: "8", credit: "50", rule: { ...RULE, maxRepay: "0" }, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, null, NOW, "UTC");
  // #then it says so
  assert.equal(next, "Your rule's repay cap is 0, so income repays nothing. Raise it in Rules.");
});

test("a debt with no rule to repay it points to Rules", () => {
  // #given a vault with debt and a rule that repays nothing
  const position = { debt: "8", credit: "50", rule: { ...RULE, repayBps: 0 }, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, null, NOW, "UTC");
  // #then it says nothing repays it yet
  assert.equal(next, "No rule repays it yet. Set one in Rules.");
});

test("a paused vault says its rule repays nothing for now", () => {
  // #given a paused vault with a rule
  const position = { debt: "8", credit: "50", rule: RULE, paused: true, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, null, NOW, "UTC");
  // #then it says the rule is paused
  assert.equal(next, "Your rule is paused, so income repays nothing for now.");
});

test("an automatic repayment that last ran a day ago is due today", () => {
  // #given a live automatic repayment that landed 25 hours ago
  const automatic: AutomaticRepayment = {
    cap: "3",
    periodSeconds: 86_400,
    status: "live",
    repayments: [{ sentAt: "2026-12-28T08:00:00Z", status: "landed" }],
  };
  const position = { debt: "8", credit: "50", rule: RULE, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, automatic, NOW, "UTC");
  // #then the automatic repayment wins over the share of income, and it's due today
  assert.equal(next, "Repays up to 3.00 USDC from cash today, on its own.");
});

test("an automatic repayment that just ran names the day it runs next, skipping failed tries", () => {
  // #given a live automatic repayment that landed an hour ago, then a try that failed
  const automatic: AutomaticRepayment = {
    cap: "3",
    periodSeconds: 86_400,
    status: "live",
    repayments: [
      { sentAt: "2026-12-29T08:30:00Z", status: "failed" },
      { sentAt: "2026-12-29T08:00:00Z", status: "landed" },
    ],
  };
  const position = { debt: "8", credit: "50", rule: RULE, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, automatic, NOW, "UTC");
  // #then the next day follows the one that landed
  assert.equal(next, "Repays up to 3.00 USDC from cash on 30 Dec 2026, on its own.");
});

test("an automatic repayment that isn't live yet leaves the vault's own rule in charge", () => {
  // #given an automatic repayment the owner asked for but the chain doesn't show yet
  const automatic: AutomaticRepayment = { cap: "3", periodSeconds: 86_400, status: "asked", repayments: [] };
  const position = { debt: "8", credit: "50", rule: RULE, paused: false, creditBlockers: [] };
  // #when the rail reads its credit line
  const { next } = creditLine(position, automatic, NOW, "UTC");
  // #then the vault's rule is what's named
  assert.equal(next, "The next payment in repays 30% of it, up to 50.00 USDC.");
});
