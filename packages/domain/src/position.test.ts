import assert from "node:assert/strict";
import { test } from "node:test";
import { maxBorrow } from "./blend.ts";
import { summarize, type Reading } from "./position.ts";
import { POOL, POSITIONS, USDC, XLM } from "../test/fixtures.ts";

const FLOOR = 12_500_000n;
const reading = (changes: Partial<Reading> = {}): Reading => ({
  pool: POOL,
  positions: POSITIONS,
  usdc: USDC,
  cash: 6_000_000n,
  reserve: 1_000_000n,
  creditBlockers: [],
  ...changes,
});

test("collateral is valued at the pool's own price and decimals", () => {
  const position = summarize(reading(), FLOOR);
  assert.equal(position.collateral.length, 1);
  const [xlm] = position.collateral;
  assert.equal(xlm!.asset, XLM);
  // 1,999.16 XLM of b-tokens at the fixture's b-rate is 2,000.0037654 XLM, priced at 0.115249 USD.
  assert.equal(xlm!.amount, 20_000_037_654n);
  assert.equal(xlm!.value, (xlm!.amount * 1_152_490n) / 10_000_000n);
  assert.equal(position.collateralValue, xlm!.value);
});

test("pay up to is cash plus credit, fee included, in whole CCTP units", () => {
  const position = summarize(reading(), FLOOR);
  const credit = maxBorrow(POOL, POSITIONS, USDC, FLOOR);
  assert.equal(position.credit, credit);
  const expected = 6_000_000n + credit;
  assert.equal(position.payUpTo, expected - (expected % 10n));
  assert.equal(position.payUpTo % 10n, 0n);
});

test("a price blocker removes credit from what can be paid but still reports it", () => {
  const position = summarize(reading({ creditBlockers: ["the pool's price is 3 hours old"] }), FLOOR);
  assert.ok(position.credit > 0n);
  assert.equal(position.payUpTo, 6_000_000n);
});

test("a vault with no collateral has no credit and never a negative amount to pay", () => {
  const position = summarize(reading({ positions: { collateral: {}, liabilities: {} }, cash: 0n }), FLOOR);
  assert.equal(position.credit, 0n);
  assert.equal(position.payUpTo, 0n);
  assert.equal(position.health, null);
  assert.equal(position.debt, 0n);
});

test("with no XLM price the position still reads, with cash to pay from and no made-up health or value", () => {
  // #given a vault with debt and a pool whose oracle has no XLM price
  const pool = { ...POOL, prices: { [USDC]: POOL.prices[USDC]! } };

  // #when it is summarized
  const position = summarize(reading({ pool, creditBlockers: ["XLM: the pool's oracle has no price"] }), FLOOR);

  // #then cash pays, and everything that needs the price is unknown or zero
  assert.deepEqual(
    [position.payUpTo, position.credit, position.health, position.collateral[0]!.price, position.collateralValue],
    [6_000_000n, 0n, null, null, null],
  );
});

/** The 24 Dec pool with nearly all of its USDC lent out. */
const SHORT = {
  ...POOL,
  reserves: POOL.reserves.map((each) => (each.asset === USDC ? { ...each, data: { ...each.data, d_supply: 10_117_000_000_000n } } : each)),
};

test("credit stops at what the pool has left to lend, and names the pool", () => {
  // #given a vault whose collateral would cover far more than a nearly empty pool can lend
  const covered = summarize(reading(), FLOOR).credit;

  // #when it is summarized
  const position = summarize(reading({ pool: SHORT }), FLOOR);

  // #then its credit is all the pool has, and the pool is what limits it
  assert.ok(position.poolFree > 0n && position.poolFree < covered, `${position.poolFree}`);
  assert.deepEqual([position.credit, position.creditLimitedBy], [position.poolFree, "pool"]);
});

test("credit under what the pool can lend is limited by the collateral", () => {
  // #given the pool as it was, with plenty to lend
  // #when the vault is summarized
  const position = summarize(reading(), FLOOR);

  // #then the collateral is the limit, and the pool still shows what it has
  assert.equal(position.creditLimitedBy, "collateral");
  assert.ok(position.poolFree > position.credit);
});
