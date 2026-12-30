import assert from "node:assert/strict";
import { test } from "node:test";
import type { Receipt } from "./api.ts";
import { exact, rank, receiptHeadline, stages } from "./receipt-words.ts";

const receipt = (fields: Partial<Receipt>): Receipt => ({ direction: "out", funds: "in_transit", sent: "5.0000000", delivered: null, recipient: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", ...fields }) as Receipt;

test("only income has a split stage", () => {
  // #then a payout ends at delivery
  assert.deepEqual([stages(receipt({})).length, stages(receipt({ direction: "in" })).at(-1)?.label], [3, "Split"]);
});

test("a stopped transfer ranks below every stage", () => {
  // #given a rejected transfer
  // #then it reached none of them
  assert.ok(stages(receipt({})).every(({ reached }) => rank("SOURCE_REJECTED") < rank(reached)));
});

for (const [what, fields, headline] of [
  ["delivered", { funds: "delivered", delivered: "4.9500000" }, /^4\.95 USDC delivered to .* on Base\.$/],
  ["still moving", {}, /^5\.00 USDC on its way to .* on Base\.$/],
  ["that never left", { funds: "not_sent" }, /^Nothing left the vault\.$/],
  ["stuck", { funds: "needs_attention" }, /needs a look\.$/],
] as [string, Partial<Receipt>, RegExp][])
  test(`the headline of a payout ${what} says so`, () => {
    // #then it never claims more than happened
    assert.match(receiptHeadline(receipt(fields)), headline);
  });

test("income names the chain it came from", () => {
  // #given a payment delivered from Arbitrum
  const paid = receipt({ direction: "in", funds: "delivered", delivered: "2", chain: { key: "arbitrum-sepolia", name: "Arbitrum Sepolia" } });
  // #then the headline does too
  assert.equal(receiptHeadline(paid), "Got paid 2.00 USDC from Arbitrum.");
});

test("every digit of a split is shown", () => {
  // #then nothing is rounded away and short amounts still get two decimals
  assert.deepEqual([exact("1.2345678"), exact("2")], ["1.2345678", "2.00"]);
});
