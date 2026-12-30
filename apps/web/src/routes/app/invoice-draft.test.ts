import assert from "node:assert/strict";
import { test } from "node:test";
import { check, MAX_TITLE, today } from "./invoice-draft.ts";

test("an invoice due today for the most allowed has no problems", () => {
  // #given each field at its limit
  // #then all pass
  assert.deepEqual(check({ title: "x".repeat(MAX_TITLE), amount: "1000000", dueOn: today() }), {});
});

test("every field past its limit is named", () => {
  // #given a title too long, an amount too big and a day gone by
  const problems = check({ title: "x".repeat(MAX_TITLE + 1), amount: "1000000.000001", dueOn: "2020-01-01" });
  // #then each has its problem
  assert.deepEqual(Object.keys(problems), ["title", "amount", "dueOn"]);
});

test("a blank title and a zero amount are refused, and no due date is fine", () => {
  // #then only those two are named
  assert.deepEqual(Object.keys(check({ title: "  ", amount: "0", dueOn: "" })), ["title", "amount"]);
});
