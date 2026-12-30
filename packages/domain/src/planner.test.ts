import assert from "node:assert/strict";
import { test } from "node:test";
import { POOL_MIN_HEALTH, SCALAR_7, borrow, borrowRate, freeToLend, health, maxBorrow, utilization } from "./blend.ts";
import { feeForBps } from "./finality.ts";
import { planFunding, type Constraints, type Situation } from "./planner.ts";
import { POOL, POSITIONS, USDC, XLM } from "../test/fixtures.ts";
import { amountOut } from "./swap.ts";

/** The pool accepted a borrow 0.01 USDC under this and refused one 0.01 USDC over it. */
const OBSERVED_LIMIT = 2_211_182_189n;

const situation = (changes: Partial<Situation> = {}): Situation => ({
  pool: POOL,
  positions: POSITIONS,
  usdc: USDC,
  cash: 6_000_000n,
  forwardFee: 52_666n,
  creditBlockers: [],
  sale: null,
  ...changes,
});
/** Soroswap's testnet pair as read on 24 Dec 2026, oriented to sell XLM. */
const SALE = { asset: XLM, market: { reserveIn: 19_206_038_407_503n, reserveOut: 8_611_100_651_802n }, slippageBps: 100 };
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
  const borrowed = borrow(POOL, clear, USDC, ONE_USDC);
  assert.equal(health(POOL, clear)?.factor, null);
  assert.ok(health(borrowed.pool, borrowed.positions)!.factor! > SCALAR_7);
});

test("the burn covers the fee so the recipient gets at least the amount, in CCTP precision", () => {
  const { burn, maxFee, recipientGetsAtLeast } = planFunding(ONE_USDC, situation(), allowing);
  assert.equal(maxFee, 526_660n);
  assert.equal(burn, 10_526_660n);
  assert.equal(burn % 10n, 0n);
  assert.equal(recipientGetsAtLeast, ONE_USDC);
});

test("a payout from a route Circle charges a burn fee on still delivers the whole amount", () => {
  // #given Circle quoting 2 basis points on the burn beside its forwarding fee
  const { burn, maxFee, recipientGetsAtLeast } = planFunding(ONE_USDC, situation({ burnFeeBps: 2 }), allowing);

  // #then the fee limit covers both, and what is left after both is the amount
  const burned = burn / 10n;
  const charged = 52_666n + feeForBps(burned, 2);
  assert.deepEqual([maxFee / 10n >= charged, burned - charged >= recipientGetsAtLeast, maxFee], [true, true, 528_770n]);
});

test("with no spare cash, splitting is refused for that reason alone", () => {
  const empty = planFunding(ONE_USDC, situation({ cash: 0n }), allowing);
  assert.deepEqual(kinds(empty).cash_and_credit, ["there is no cash to put towards it"]);

  const keptBack = planFunding(ONE_USDC, situation({ cash: 20_000_000n }), { ...allowing, keepCash: 20_000_000n });
  assert.deepEqual(kinds(keptBack).cash_and_credit, ["there is no cash to put towards it"]);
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

test("a sale covers the payment even if the price moves by the slippage allowed", () => {
  // #given a vault with no cash that can sell XLM
  const plan = planFunding(ONE_USDC, situation({ cash: 0n, sale: SALE }), allowing);
  const sell = plan.plans.find(({ kind }) => kind === "sell")!;
  // #when the whole payment is sold for
  // #then the vault asks for at least the burn, and the pair pays at least 1% more
  assert.equal(sell.feasible, true, sell.reasons.join("; "));
  assert.equal(sell.sold!.minimum, plan.burn);
  assert.equal(sell.sold!.expected, amountOut(SALE.market, sell.sold!.amount));
  assert.ok(sell.sold!.expected * 10_000n >= plan.burn * 10_100n);
  assert.equal(sell.borrowed, 0n);
  assert.equal(sell.debtAfter, sell.debtBefore);
  assert.ok(sell.collateralAfter < sell.collateralBefore);
});

test("a mix sells half and borrows half of the same payment", () => {
  // #given the same vault
  const plan = planFunding(ONE_USDC, situation({ cash: 0n, sale: SALE }), allowing);
  const mix = plan.plans.find(({ kind }) => kind === "sell_and_credit")!;
  const sell = plan.plans.find(({ kind }) => kind === "sell")!;
  // #when part is sold and part borrowed
  // #then the two parts add up to the burn and less is sold than in the sale alone
  assert.equal(mix.feasible, true, mix.reasons.join("; "));
  assert.equal(mix.borrowed + mix.sold!.minimum, plan.burn);
  assert.ok(mix.sold!.amount < sell.sold!.amount);
  assert.deepEqual(mix.call, { method: "sell_and_pay_out", borrow: mix.borrowed, sale: mix.sold });
});

test("a vault that can't sell is told so, and keep_holdings never sells", () => {
  // #given no market, then an owner who keeps their holdings
  const cannot = kinds(planFunding(ONE_USDC, situation({ cash: 0n }), allowing));
  const keeps = planFunding(ONE_USDC, situation({ cash: 0n, sale: SALE }), { ...allowing, objective: "keep_holdings" });
  // #then neither offers a sale, and the second recommends credit
  assert.deepEqual(cannot.sell, ["this vault can't sell its collateral"]);
  assert.deepEqual(kinds(keeps).sell, ["selling is off"]);
  assert.equal(keeps.recommended, "credit");
});

test("no_debt sells before it would ever borrow", () => {
  // #given an owner who never borrows and a vault with no cash
  const plan = planFunding(ONE_USDC, situation({ cash: 0n, sale: SALE }), { ...allowing, objective: "no_debt" });
  // #then the sale is the plan
  assert.equal(plan.recommended, "sell");
});

test("a sale's cost is measured against the pool's own oracle price", () => {
  // #given the testnet pair, which pays far more per XLM than the oracle's price
  const sell = planFunding(ONE_USDC, situation({ cash: 0n, sale: SALE }), allowing).plans.find(({ kind }) => kind === "sell")!;
  // #then the cost is negative, a gain, and says so rather than hiding it
  assert.ok(sell.saleCost! < 0n, `${sell.saleCost}`);
});

/** The pool while its oracle has no XLM price. */
const UNPRICED = { ...POOL, prices: { [USDC]: POOL.prices[USDC]! } };

test("with no XLM price a payment still goes out from cash", () => {
  // #given a vault with debt, enough cash, and a pool whose oracle has no XLM price
  // #when the payment is planned
  const plan = planFunding(ONE_USDC, situation({ pool: UNPRICED, cash: 20_000_000n }), allowing);

  // #then cash pays it
  assert.equal(plan.recommended, "cash");
});

test("with no XLM price credit is refused for that reason", () => {
  // #given the same pool and a vault short of cash
  // #when the payment is planned
  const plan = planFunding(ONE_USDC, situation({ pool: UNPRICED }), allowing);

  // #then the credit plan names the missing price
  assert.deepEqual(kinds(plan).credit, ["the pool has no price for the collateral right now, so it can't lend against it"]);
});

test("with no XLM price a vault in debt can't sell collateral, and one with no debt can", () => {
  // #given the same pool, once with debt and once without
  const sale = { pool: UNPRICED, cash: 0n, sale: SALE };
  const clear = { collateral: POSITIONS.collateral, liabilities: {} };

  // #when a sale is planned for each
  const [owing, free] = [situation(sale), situation({ ...sale, positions: clear })].map((each) => kinds(planFunding(ONE_USDC, each, allowing)).sell);

  // #then the pool would refuse the first and allow the second, as its own health check does
  assert.deepEqual([owing, free], [["the pool has no price for the collateral right now, so it can't release any while there's debt"], true]);
});

test("a sale with no oracle price to compare with reports no cost rather than a gain", () => {
  // #given a vault with no debt and no XLM price
  const clear = { collateral: POSITIONS.collateral, liabilities: {} };

  // #when a sale is planned
  const plan = planFunding(ONE_USDC, situation({ pool: UNPRICED, positions: clear, cash: 0n, sale: SALE }), allowing);

  // #then its cost is unknown
  assert.equal(plan.plans.find(({ kind }) => kind === "sell")!.saleCost, null);
});

test("a market that can't be read stops only the sale, and says so", () => {
  // #given a vault with cash whose market didn't answer
  const saleBlocker = "Soroswap's price for XLM can't be read right now";

  // #when a payment is planned
  const plan = planFunding(ONE_USDC, situation({ cash: 20_000_000n, saleBlocker }), allowing);

  // #then cash still pays, and the sale names the market
  assert.deepEqual([plan.recommended, kinds(plan).sell], ["cash", [saleBlocker]]);
});

test("the pool lends up to its maximum utilization and not a unit more", () => {
  // #given what the pool says it can still lend
  const free = freeToLend(POOL, USDC);
  const rich = { collateral: { "0": 10n ** 18n }, liabilities: {} };

  // #when a vault with more than enough collateral borrows exactly that, then ten units more
  const [all, over] = [free, free + 10n].map((amount) => borrow(POOL, rich, USDC, amount).refusal);

  // #then the pool accepts the first and is short for the second
  assert.deepEqual([all, over], [null, "the pool has too little left to lend"]);
});
