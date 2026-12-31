import assert from "node:assert/strict";
import { test } from "node:test";
import type { Position } from "../../lib/api.ts";
import { creditHint, headline, lede } from "./overview-words.ts";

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

for (const [what, given, expected] of [
  ["credit with no debt yet names the floor it keeps", { credit: "1.4800000", health: null }, "Keeps health at 1.25 or more"],
  ["credit in use shows its health", { credit: "0.4300000", health: "1.76" }, "Health 1.76, floor 1.25"],
  ["a vault with no credit asks for collateral", { credit: "0", health: null }, "Add collateral to open credit"],
] as const)
  test(`on the overview, ${what}`, () => {
    // #given a vault with that credit and health
    const vault = { ...position("0", "20.0000000"), creditBlockers: [], minHealth: "1.25", ...given } as unknown as Position;

    // #then the hint fits it
    assert.equal(creditHint(vault), expected);
  });
