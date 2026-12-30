import assert from "node:assert/strict";
import { test } from "node:test";
import { cadence, readDraft, type Draft } from "./schedule-draft.ts";

const DRAFT: Draft = { destination: "base-sepolia", recipient: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", amount: "25", everyDays: 7, startsOn: "2027-01-10", endsOn: "", maxTotal: "25", memo: "Rent", allowCredit: false, feeCap: "0.50" };

test("a limit that covers exactly one run is enough", () => {
  // #then there's no error
  assert.equal(readDraft(DRAFT), null);
});

for (const [what, change, error] of [
  ["a recipient that isn't an address", { recipient: "0x12" }, /recipient's address/],
  ["a recipient whose capitals are wrong", { recipient: "0x036cBD53842c5426634e7929541eC2318f3dCF7e" }, /checksum/],
  ["a run of nothing", { amount: "0" }, /what each run pays/],
  ["a limit below one run", { maxTotal: "24.99" }, /cover at least one run/],
  ["a fee cap that isn't a number", { feeCap: "" }, /pay Circle in fees/],
  ["a blank note", { memo: " " }, /what the payments are for/],
  ["an end before the start", { endsOn: "2027-01-09" }, /before the first/],
] as const)
  test(`a schedule is refused with ${what}`, () => {
    // #then the owner is told
    assert.match(readDraft({ ...DRAFT, ...change }) ?? "", error);
  });

test("a gap between runs that has no name is said in days", () => {
  // #then a known one uses its name
  assert.deepEqual([cadence(14), cadence(10)], ["every two weeks", "every 10 days"]);
});
