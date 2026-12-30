import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, note, OUTSIDE, REFUSED_FILTER, type Filter } from "./activity-words.ts";
import type { ActivityItem, TransferActivity } from "./api.ts";

const transfer = (fields: Partial<TransferActivity>): TransferActivity => ({ kind: "transfer", direction: "in", funds: "delivered", madeOutsideApp: false, paymentsInAllocation: 1, allocation: null, invoice: null, ...fields }) as TransferActivity;
const REPAID = { repaid: "20000000" } as NonNullable<TransferActivity["allocation"]>;

test("a refused call shows under all and refused, and never as money in or out", () => {
  // #given a refusal
  const refusal = { kind: "refusal" } as ActivityItem;
  const filters: Filter[] = ["all", REFUSED_FILTER, "in", "out"];
  // #then two filters show it
  assert.deepEqual(filters.map((filter) => matches(refusal, filter)), [true, true, false, false]);
});

for (const [what, item, line] of [
  ["a payout made outside the app", transfer({ direction: "out", madeOutsideApp: true }), OUTSIDE],
  ["a payout that never left", transfer({ direction: "out", funds: "not_sent" }), "Nothing left the vault"],
  ["income the rule split", transfer({ allocation: REPAID }), "2.00 repaid by your rule"],
  ["income split together with another payment", transfer({ allocation: REPAID, paymentsInAllocation: 2 }), "2.00 repaid by your rule, across 2 payments"],
  ["income for an invoice, not split yet", transfer({ invoice: { title: "March" } as TransferActivity["invoice"] }), "March"],
] as const)
  test(`the line under ${what} says so`, () => {
    // #then it reads as expected
    assert.equal(note(item), line);
  });
