import assert from "node:assert/strict";
import { test } from "node:test";
import type { FeedComparison, PriceCheck } from "./api.ts";
import { creditPause, priceAge } from "./credit-pause.ts";

const USDC = { asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA", symbol: "USDC", poolAgeSeconds: 241 };
const XLM = { asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", symbol: "XLM", poolAgeSeconds: 241 };
const freshFeed = (gapBps: number): FeedComparison => ({ source: "RedStone", ageSeconds: 166, fresh: true, gapBps });

/** The check while RedStone's XLM price is 90,301 seconds old, past its 24-hour heartbeat and the hour allowed on top. */
const staleXlm: PriceCheck = {
  checkedAt: 1798574641,
  ok: false,
  blockers: ["XLM: no independent price is recent enough to compare"],
  assets: [
    { ...USDC, feeds: [{ source: "RedStone", ageSeconds: 9221, fresh: true, gapBps: 1 }], blockers: [] },
    { ...XLM, feeds: [{ source: "RedStone", ageSeconds: 90301, fresh: false, gapBps: -15 }], blockers: ["XLM: no independent price is recent enough to compare"] },
  ],
};

test("credit isn't paused while the prices check out", () => {
  // #given prices that pass the check
  const prices: PriceCheck = { checkedAt: 1798574641, ok: true, blockers: [], assets: [{ ...XLM, feeds: [freshFeed(-15)], blockers: [] }] };

  // #when the pause is read
  // #then there is none
  assert.equal(creditPause(prices), null);
});

test("a stale RedStone XLM price says how old it is, that credit reopens when it updates, and that cash still pays", () => {
  // #given the check while RedStone's XLM price is over 25 hours old
  // #when the pause is read
  const pause = creditPause(staleXlm);

  // #then it names the feed, the asset and the age in plain words
  assert.deepEqual(pause, {
    why: "RedStone last updated its XLM price 25 h 5 min ago. It should update at least once a day, so there's nothing recent to check the pool's price against.",
    next: "Credit opens again once RedStone updates. Paying from cash still works.",
  });
});

test("a price too far from the pool's gives the API's reason and reopens once the prices check out", () => {
  // #given a fresh RedStone XLM price 350 basis points from the pool's
  const blocker = "XLM: the pool's price is 350 basis points from RedStone";
  const prices: PriceCheck = { checkedAt: 1798574641, ok: false, blockers: [blocker], assets: [{ ...XLM, feeds: [freshFeed(350)], blockers: [blocker] }] };

  // #when the pause is read
  // #then it carries the reason and the way back
  assert.deepEqual(creditPause(prices), {
    why: "XLM: the pool's price is 350 basis points from RedStone.",
    next: "Credit opens again once the prices check out. Paying from cash still works.",
  });
});

test("a retired pool promises no reopening, since new prices won't change it", () => {
  // #given a vault on a retired pool whose prices are otherwise fine
  const retired = "this vault's Blend pool is retired, so it lends nothing new. Repaying and withdrawing still work";
  const prices: PriceCheck = { checkedAt: 1798574641, ok: false, blockers: [retired], assets: [{ ...XLM, feeds: [freshFeed(-15)], blockers: [] }] };

  // #when the pause is read
  // #then it only says cash still pays
  assert.equal(creditPause(prices)?.next, "Paying from cash still works.");
});

test("a price's age reads in hours and minutes, never under a minute", () => {
  // #given ages of 20 seconds, 45 minutes, exactly an hour and 7,501 seconds
  // #when each is read
  const read = [20, 45 * 60, 3600, 7501].map(priceAge);

  // #then each is in plain hours and minutes
  assert.deepEqual(read, ["1 min", "45 min", "1 h", "2 h 5 min"]);
});
