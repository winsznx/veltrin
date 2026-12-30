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
  forwardFee: 52_666n,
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

test("pay up to is cash plus credit less the fee, in whole CCTP units", () => {
  const position = summarize(reading(), FLOOR);
  const credit = maxBorrow(POOL, POSITIONS, USDC, FLOOR);
  assert.equal(position.credit, credit);
  const expected = 6_000_000n + credit - 526_660n;
  assert.equal(position.payUpTo, expected - (expected % 10n));
  assert.equal(position.payUpTo % 10n, 0n);
});

test("a price blocker removes credit from what can be paid but still reports it", () => {
  const position = summarize(reading({ creditBlockers: ["the pool's price is 3 hours old"] }), FLOOR);
  assert.ok(position.credit > 0n);
  assert.equal(position.payUpTo, 6_000_000n - 526_660n);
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
    [6_000_000n - 526_660n, 0n, null, null, null],
  );
});
