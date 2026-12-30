import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrices } from "@veltrin/domain/prices";
import { redstoneMaxAge } from "./feeds.ts";

const NOW = 1_798_574_641;
const HOUR = 3600;

/** The pool's XLM price against RedStone's, `age` seconds old and `redstone` at eight decimals. */
const xlm = (age: number, redstone = 10_902_744n) =>
  checkPrices(
    [
      {
        asset: "xlm",
        symbol: "XLM",
        needed: 1,
        pool: { price: 1_092_584n, decimals: 7, timestamp: NOW },
        independent: [{ source: "RedStone", quote: { price: redstone, decimals: 8, timestamp: NOW - age }, maxAgeSeconds: redstoneMaxAge("XLM") }],
      },
    ],
    NOW,
  );

test("a RedStone XLM price quiet for hours because XLM hasn't moved still lets credit through", () => {
  // #given RedStone's XLM price 7,501 seconds old, as the live API read it on 29 Dec 2026
  // #when prices are checked
  // #then nothing blocks credit
  assert.deepEqual(xlm(7_501).blockers, []);
});

test("a RedStone XLM price written right at its 24-hour heartbeat is still fresh", () => {
  // #given a price 24 hours and 10 seconds old, as late as this adapter's heartbeat writes have landed
  // #when prices are checked
  // #then credit stays open
  assert.equal(xlm(24 * HOUR + 10).ok, true);
});

test("a RedStone XLM price past its heartbeat and an hour stops credit", () => {
  // #given a price a second over 25 hours old, so RedStone missed its own rule
  // #when prices are checked
  // #then there is no second opinion
  assert.deepEqual(xlm(25 * HOUR + 1).blockers, ["XLM: no independent price is recent enough to compare"]);
});

test("a quiet RedStone price still catches a pool price over 2% away", () => {
  // #given RedStone's price 20 hours old and 3% above the pool's
  // #when prices are checked
  // #then the gap stops credit, however old the fresh price is
  assert.deepEqual(xlm(20 * HOUR, 11_253_615n).blockers, ["XLM: the pool's price is 300 basis points from RedStone"]);
});

test("USDC's limit follows its own 12-hour heartbeat", () => {
  // #given RedStone's published USDC rule
  // #when its limit is read
  // #then it's the heartbeat and an hour
  assert.equal(redstoneMaxAge("USDC"), 13 * HOUR);
});
