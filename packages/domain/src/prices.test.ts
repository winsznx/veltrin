import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrices, gapBps, type AssetPrices, type IndependentFeed } from "./prices.ts";

const NOW = 1_798_073_151;
/** XLM as the pool, Reflector and RedStone priced it on 24 Dec 2026, with the pool's price ten minutes old. */
const xlm = (changes: Partial<AssetPrices> = {}): AssetPrices => ({
  asset: "xlm",
  symbol: "XLM",
  needed: 2,
  pool: { price: 1_152_490n, decimals: 7, timestamp: NOW - 600 },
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

test("a pool price past fifteen minutes blocks credit, as the aggregator would refuse it", () => {
  // #given pool prices 900 and 901 seconds old
  const aged = (seconds: number) => checkPrices([xlm({ pool: { price: 1_152_490n, decimals: 7, timestamp: NOW - seconds } })], NOW);

  // #when each is checked
  // #then only the older one stops credit
  assert.deepEqual([aged(900).blockers, aged(901).blockers], [[], ["XLM: the pool's price is out of date"]]);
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
  assert.equal(checkPrices([xlm({ ...oneLeft, asset: "usdc", symbol: "USDC", needed: 1 })], NOW).ok, true);
});

test("a RedStone quote past its limit no longer counts for collateral", () => {
  // #given RedStone's XLM price 22,638 seconds old, under a feed limit of two hours
  const redstone = { source: "RedStone", quote: { price: 11_495_880n, decimals: 8, timestamp: NOW - 22_638 }, maxAgeSeconds: 7_200 };
  const checked = checkPrices([xlm({ independent: [xlm().independent[0]!, redstone] })], NOW);
  // #then it isn't fresh, and credit against XLM stops
  assert.equal(checked.assets[0]!.feeds[1]!.fresh, false);
  assert.equal(checked.ok, false);
});

test("every asset in the position is checked", () => {
  const usdc = xlm({ asset: "usdc", symbol: "USDC", needed: 1, pool: null });
  assert.deepEqual(checkPrices([xlm(), usdc], NOW).blockers, ["USDC: the pool's oracle has no price"]);
});

/** XLM on a pool whose oracle reads Reflector, so RedStone is the only second opinion and the one that's needed. */
const onlyRedStone = (redstone: Partial<IndependentFeed["quote"] & object> | null, pool = xlm().pool): AssetPrices =>
  xlm({
    needed: 1,
    pool,
    independent: [
      { source: "RedStone", quote: redstone === null ? null : { price: 11_495_880n, decimals: 8, timestamp: 1_798_067_730, ...redstone }, maxAgeSeconds: 7_200 },
    ],
  });

test("with RedStone the only second opinion, a fresh RedStone price within 2% lets credit through", () => {
  // #given the pool's XLM price 26 basis points from a fresh RedStone price
  // #when prices are checked
  const checked = checkPrices([onlyRedStone({})], NOW);
  // #then nothing blocks credit
  assert.deepEqual(checked.blockers, []);
});

test("with RedStone the only second opinion, a gap over 2% from RedStone refuses credit", () => {
  // #given RedStone's XLM price 201 basis points above the pool's
  const pool = { price: 10_000_000n, decimals: 7, timestamp: NOW };
  const apart = onlyRedStone({ price: 10_201_000n * 10n, timestamp: NOW }, pool);
  // #when prices are checked
  const checked = checkPrices([apart], NOW);
  // #then the gap blocks credit, while 200 basis points still passes
  assert.deepEqual(checked.blockers, ["XLM: the pool's price is 201 basis points from RedStone"]);
  assert.equal(checkPrices([onlyRedStone({ price: 10_200_000n * 10n, timestamp: NOW }, pool)], NOW).ok, true);
});

test("with RedStone the only second opinion, a stale or missing RedStone price refuses credit", () => {
  // #given RedStone's XLM price past its feed's limit, here two hours, and no RedStone price at all
  const stale = onlyRedStone({ timestamp: NOW - 7_201 });
  const missing = onlyRedStone(null);
  // #when prices are checked
  // #then neither leaves a second opinion, so credit stops
  assert.deepEqual(checkPrices([stale], NOW).blockers, ["XLM: no independent price is recent enough to compare"]);
  assert.deepEqual(checkPrices([missing], NOW).blockers, ["XLM: no independent price is recent enough to compare"]);
});

test("an asset configured to need no second opinion is refused, never waved through", () => {
  // #given XLM set to need zero independent prices
  // #when prices are checked
  const checked = checkPrices([xlm({ needed: 0 })], NOW);
  // #then credit stops rather than skip the comparison
  assert.deepEqual(checked.blockers, ["XLM: no independent price is configured to compare"]);
});
