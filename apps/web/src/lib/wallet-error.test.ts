import assert from "node:assert/strict";
import { test } from "node:test";
import { explain } from "./wallet-error.ts";

for (const [what, error, message] of [
  ["a closed prompt", new Error("User declined access"), "You closed the wallet without signing. Nothing was sent."],
  ["a wallet that isn't there", { message: "Rabet is not installed" }, "That wallet isn't available in this browser. Install it or pick another."],
  ["anything else, in the wallet's own words", "ledger is locked", "The wallet said: ledger is locked"],
] as const)
  test(`the wallet's error is worded for ${what}`, () => {
    // #when the wallet's error is read
    // #then it says what happened
    assert.equal(explain(error).message, message);
  });
