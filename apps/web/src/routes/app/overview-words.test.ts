import assert from "node:assert/strict";
import { test } from "node:test";
import type { Position } from "../../lib/api.ts";
import { headline, lede } from "./overview-words.ts";

const position = (cash: string, xlm: string, rule: Position["rule"] = null): Position => ({ cash, payUpTo: "40.0000000", rule, collateral: [{ asset: "C", symbol: "XLM", amount: xlm, price: null, value: null }] }) as unknown as Position;

for (const [what, given, expected] of [
  ["an empty vault asks for XLM", position("0", "0"), /^Your vault is ready/],
  ["cash alone says how much there is", position("5.0000000", "0"), /^You have 5\.00 USDC to pay with/],
  ["a holder is told what they can pay while keeping it", position("5.0000000", "100.0000000"), /^You can pay up to 40\.00 USDC today, .* keep all 100.* XLM\.$/],
] as const)
  test(`on the overview, ${what}`, () => {
    // #then the headline matches the vault
    assert.match(headline(given), expected);
  });

test("the overview suggests a rule only while there's none", () => {
  // #then a vault with one says income splits by it
  assert.deepEqual([/Set a rule/.test(lede(position("0", "0"))), /Set a rule/.test(lede(position("0", "0", { repayBps: 1, reserveBps: 1, maxRepay: "1" })))], [true, false]);
});
