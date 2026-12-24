import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrices, gapBps, type AssetPrices } from "./prices.ts";

const NOW = 1_798_073_151;
/** XLM as the pool, Reflector and RedStone reported it on 24 Dec 2026. */
const xlm = (changes: Partial<AssetPrices> = {}): AssetPrices => ({
  asset: "xlm",
  symbol: "XLM",
  stable: false,
  pool: { price: 1_152_490n, decimals: 7, timestamp: 1_798_070_700 },
  independent: [
    { source: "Reflector", quote: { price: 11_468_202_602_728n, decimals: 14, timestamp: 1_798_073_100 }, maxAgeSeconds: 900 },
    { source: "RedStone", quote: { price: 11_495_880n, decimals: 8, timestamp: 1_798_067_730 }, maxAgeSeconds: 7_200 },
  ],
  ...changes,
});

test("compares prices published with different decimals", () => {
  const [reflector, redstone] = checkPrices([xlm()], NOW).assets[0]!.feeds;
  assert.equal(reflector!.gapBps, -50);
  assert.equal(redstone!.gapBps, -26);
  assert.equal(gapBps({ price: 100n, decimals: 2, timestamp: 0 }, { price: 1_030_000n, decimals: 6, timestamp: 0 }), 300);
});

test("today's prices pass", () => {
  assert.deepEqual(checkPrices([xlm()], NOW).blockers, []);
});

test("an old pool price blocks credit", () => {
  const stale = xlm({ pool: { price: 1_152_490n, decimals: 7, timestamp: NOW - 3 * 3600 } });
  assert.deepEqual(checkPrices([stale], NOW).blockers, ["XLM: the pool's price is out of date"]);
});

test("a missing pool price or impossible decimals block credit", () => {
  assert.deepEqual(checkPrices([xlm({ pool: null })], NOW).blockers, ["XLM: the pool's oracle has no price"]);
  const odd = xlm({ pool: { price: 1n, decimals: 40, timestamp: NOW } });
  assert.deepEqual(checkPrices([odd], NOW).blockers, ["XLM: the pool's oracle reports impossible decimals"]);
});

test("a pool price far from a fresh independent price blocks credit", () => {
  const moved = xlm({ pool: { price: 1_200_000n, decimals: 7, timestamp: NOW } });
  assert.deepEqual(checkPrices([moved], NOW).blockers, [
    "XLM: the pool's price is 444 basis points from Reflector",
    "XLM: the pool's price is 421 basis points from RedStone",
  ]);
});

test("a stale independent feed is not a second opinion, and with none left credit stops", () => {
  const later = NOW + 2 * 86_400;
  const pool = { price: 1_152_490n, decimals: 7, timestamp: later };
  assert.deepEqual(checkPrices([xlm({ pool })], later).blockers, ["XLM: no independent price is recent enough to compare"]);
});

test("collateral needs two fresh second opinions, a stablecoin one", () => {
  // #given one feed left for XLM, and the same for USDC
  const oneLeft = { independent: [xlm().independent[1]!] };
  // #when prices are checked
  // #then XLM credit stops, and USDC still passes
  assert.deepEqual(checkPrices([xlm(oneLeft)], NOW).blockers, [
    "XLM: only 1 independent price is recent enough, and credit against it needs 2",
  ]);
  assert.equal(checkPrices([xlm({ ...oneLeft, asset: "usdc", symbol: "USDC", stable: true })], NOW).ok, true);
});

test("a RedStone quote hours old no longer counts for collateral", () => {
  // #given RedStone's XLM price 22,638 seconds old, as in the committed credit payment, under the two-hour window
  const redstone = { source: "RedStone", quote: { price: 11_495_880n, decimals: 8, timestamp: NOW - 22_638 }, maxAgeSeconds: 7_200 };
  const checked = checkPrices([xlm({ independent: [xlm().independent[0]!, redstone] })], NOW);
  // #then it isn't fresh, and credit against XLM stops
  assert.equal(checked.assets[0]!.feeds[1]!.fresh, false);
  assert.equal(checked.ok, false);
});

test("every asset in the position is checked", () => {
  const usdc = xlm({ asset: "usdc", symbol: "USDC", stable: true, pool: null });
  assert.deepEqual(checkPrices([xlm(), usdc], NOW).blockers, ["USDC: the pool's oracle has no price"]);
});
