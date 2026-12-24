import assert from "node:assert/strict";
import { test } from "node:test";
import { POOL_MIN_HEALTH, SCALAR_7, borrow, borrowRate, health, maxBorrow, utilization, type Pool, type Positions } from "./blend.ts";
import { planFunding, type Constraints, type Situation } from "./planner.ts";

const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const RATES = { util: 9_000_000, max_util: 9_800_000, r_base: 50_000, r_one: 500_000, r_two: 1_000_000, r_three: 10_000_000 };
const FACTORS = { c_factor: 9_800_000, l_factor: 9_800_000, decimals: 7, enabled: true };

/** The testnet pool and vault as read on 24 Dec 2026. */
const POOL: Pool = {
  status: 0,
  minCollateral: 0n,
  priceDecimals: 7,
  prices: { [XLM]: 1_152_490n, [USDC]: 10_000_000n },
  reserves: [
    {
      asset: XLM,
      config: { index: 0, ...FACTORS, ...RATES },
      data: { d_rate: 1_002_097_695_047n, b_rate: 1_000_420_054_133n, ir_mod: 10_000_000n, b_supply: 702_957_070_680n, d_supply: 153_542_100_232n, last_time: 1_798_072_893n },
    },
    {
      asset: USDC,
      config: { index: 1, ...FACTORS, ...RATES },
      data: { d_rate: 1_002_975_666_848n, b_rate: 1_001_119_135_423n, ir_mod: 10_000_000n, b_supply: 10_343_135_494_651n, d_supply: 691_378_251_238n, last_time: 1_798_072_898n },
    },
  ],
};
const POSITIONS: Positions = { collateral: { "0": 19_991_640_083n }, liabilities: { "1": 2_495_208n } };
/** The pool accepted a borrow 0.01 USDC under this and refused one 0.01 USDC over it. */
const OBSERVED_LIMIT = 2_211_182_189n;

const situation = (changes: Partial<Situation> = {}): Situation => ({
  pool: POOL,
  positions: POSITIONS,
  usdc: USDC,
  cash: 6_000_000n,
  forwardFee: 52_666n,
  creditBlockers: [],
  ...changes,
});
const allowing: Constraints = { allowBorrow: true, keepCash: 0n, maxDebt: null, minHealth: 12_500_000n, objective: "lowest_cost" };
const ONE_USDC = 1_000_000n;
const kinds = (plan: ReturnType<typeof planFunding>) =>
  Object.fromEntries(plan.plans.map(({ kind, feasible, reasons }) => [kind, feasible || reasons]));

test("the borrow limit matches what the pool accepted on testnet", () => {
  const limit = maxBorrow(POOL, POSITIONS, USDC, POOL_MIN_HEALTH);
  assert.ok(limit - OBSERVED_LIMIT < 100_000n && OBSERVED_LIMIT - limit < 100_000n, `${limit}`);
  assert.equal(borrow(POOL, POSITIONS, USDC, limit).refusal, null);
  assert.equal(borrow(POOL, POSITIONS, USDC, limit + 10n).refusal, "the collateral is too small");
});

test("the rate follows the pool's curve on both sides of its target", () => {
  const usdc = POOL.reserves[1]!;
  assert.equal(borrowRate(usdc, 0n), 50_000n);
  assert.equal(borrowRate(usdc, 9_000_000n), 550_000n);
  assert.equal(borrowRate(usdc, 9_500_000n), 1_550_000n);
  assert.ok(borrowRate(usdc, utilization(usdc)) > 50_000n);
});

test("a vault with no debt has no health factor and any borrow is measured", () => {
  const clear = { collateral: POSITIONS.collateral, liabilities: {} };
  assert.equal(health(POOL, clear).factor, null);
  assert.ok(health(borrow(POOL, clear, USDC, ONE_USDC).pool, borrow(POOL, clear, USDC, ONE_USDC).positions).factor! > SCALAR_7);
});

test("the burn covers the fee so the recipient gets at least the amount, in CCTP precision", () => {
  const { burn, maxFee, recipientGetsAtLeast } = planFunding(ONE_USDC, situation(), allowing);
  assert.equal(maxFee, 526_660n);
  assert.equal(burn, 10_526_660n);
  assert.equal(burn % 10n, 0n);
  assert.equal(recipientGetsAtLeast, ONE_USDC);
});

test("cash pays when it can, and the rest is borrowed when it cannot", () => {
  const enough = planFunding(ONE_USDC, situation({ cash: 20_000_000n }), allowing);
  assert.equal(enough.recommended, "cash");
  assert.deepEqual(kinds(enough).cash_and_credit, ["cash covers it alone"]);

  const short = planFunding(ONE_USDC, situation(), allowing);
  assert.equal(short.recommended, "cash_and_credit");
  const split = short.plans.find(({ kind }) => kind === "cash_and_credit")!;
  assert.deepEqual([split.cashUsed, split.borrowed, split.cashAfter], [6_000_000n, 4_526_660n, 0n]);
  assert.equal(split.call.method, "borrow_and_pay_out");
  assert.ok(split.debtAfter > split.debtBefore + split.borrowed - 10n);
  assert.ok(split.healthAfter! < split.healthBefore!);
  assert.ok(split.dailyInterest > 0n);
});

test("nothing is borrowed unless the owner allows it", () => {
  const plan = planFunding(ONE_USDC, situation(), { ...allowing, allowBorrow: false });
  assert.equal(plan.recommended, null);
  assert.deepEqual(kinds(plan).credit, ["borrowing is off"]);
});

test("the owner's limits and a failed price check each stop new credit", () => {
  assert.ok((kinds(planFunding(ONE_USDC, situation(), { ...allowing, maxDebt: ONE_USDC })).credit as string[]).includes("debt would pass your limit"));
  assert.ok((kinds(planFunding(200n * ONE_USDC, situation(), { ...allowing, minHealth: 12_500_000n })).credit as string[]).includes("health would fall below your minimum"));
  const blocked = planFunding(ONE_USDC, situation({ creditBlockers: ["the price is stale"] }), allowing);
  assert.deepEqual(kinds(blocked).credit, ["the price is stale"]);
  assert.equal(blocked.recommended, null);
});

test("cash kept back is never spent", () => {
  const plan = planFunding(ONE_USDC, situation({ cash: 20_000_000n }), { ...allowing, keepCash: 15_000_000n });
  assert.deepEqual(kinds(plan).cash, ["it would dip into the cash you keep back"]);
  const split = plan.plans.find(({ kind }) => kind === "cash_and_credit")!;
  assert.deepEqual([split.cashUsed, split.cashAfter, split.feasible], [5_000_000n, 15_000_000n, true]);
});

test("the objective orders feasible plans and never borrows under no_debt", () => {
  const rich = situation({ cash: 20_000_000n });
  assert.equal(planFunding(ONE_USDC, rich, { ...allowing, objective: "keep_cash" }).recommended, "credit");
  assert.equal(planFunding(ONE_USDC, situation(), { ...allowing, objective: "no_debt" }).recommended, null);
});

test("a frozen pool or a reserve near its limit refuses new borrowing", () => {
  assert.equal(borrow({ ...POOL, status: 2 }, POSITIONS, USDC, ONE_USDC).refusal, "the pool is not accepting new borrowing");
  const drained = { ...POOL, reserves: [POOL.reserves[0]!, { ...POOL.reserves[1]!, data: { ...POOL.reserves[1]!.data, d_supply: 10_200_000_000_000n } }] };
  assert.equal(borrow(drained, POSITIONS, USDC, ONE_USDC).refusal, "the pool has too little left to lend");
});
