import { SCALAR_7, borrow, borrowRate, ceilDiv, collateralIn, debtIn, health, utilization, reserveOf, withdraw, type Pool, type Positions } from "./blend.ts";
import { feeForBps } from "./finality.ts";
import { amountInFor, amountOut, type Market } from "./swap.ts";

/** Stellar USDC has seven decimals and CCTP six, so a burn must be a multiple of ten Stellar units. */
const STELLAR_UNITS_PER_CCTP_UNIT = 10n;
const DAYS_PER_YEAR = 365n;

/**
 * - `cash`, `cash_and_credit`, `credit`: spend the vault's cash, borrow the rest, or borrow it all.
 * - `sell`: sell collateral for the whole payment, so nothing is borrowed.
 * - `sell_and_credit`: sell collateral for half and borrow the other half.
 */
export type PlanKind = "cash" | "cash_and_credit" | "credit" | "sell" | "sell_and_credit";

/**
 * - `lowest_cost`: spend cash before borrowing, since cash carries no interest.
 * - `keep_cash`: borrow first and leave cash where it is.
 * - `no_debt`: never borrow, selling collateral when cash falls short.
 * - `keep_holdings`: never sell, borrowing when cash falls short.
 */
export type Objective = "lowest_cost" | "keep_cash" | "no_debt" | "keep_holdings";

const ORDER: Record<Objective, PlanKind[]> = {
  lowest_cost: ["cash", "cash_and_credit", "credit", "sell_and_credit", "sell"],
  keep_cash: ["credit", "sell_and_credit", "sell", "cash_and_credit", "cash"],
  no_debt: ["cash", "sell"],
  keep_holdings: ["cash", "cash_and_credit", "credit"],
};

/** Collateral the vault can sell, and the pair it sells into. */
export interface SaleMarket {
  asset: string;
  market: Market;
  /** How far the price may move against the sale before the vault refuses it, basis points. */
  slippageBps: number;
}

/** What a plan sells. Amounts in each asset's smallest unit. */
export interface PlannedSale {
  asset: string;
  amount: bigint;
  /** USDC the pair returns at its reserves now. */
  expected: bigint;
  /** The vault refuses the sale if it would return less. */
  minimum: bigint;
}

export interface Constraints {
  /** Borrowing needs the owner's say-so. Off unless they turn it on. */
  allowBorrow: boolean;
  /** Cash the vault must still hold after paying, Stellar units. */
  keepCash: bigint;
  /** The most the vault may owe after paying, Stellar units. Null for no limit of the owner's own. */
  maxDebt: bigint | null;
  /** The owner's own floor, above the pool's, 7 decimals. */
  minHealth: bigint;
  objective: Objective;
}

export interface Situation {
  pool: Pool;
  positions: Positions;
  /** The asset borrowed and paid out. */
  usdc: string;
  /** Cash the vault holds outside its reserve, Stellar units. */
  cash: bigint;
  /** Circle's highest forwarding fee for this route, CCTP units. */
  forwardFee: bigint;
  /** Circle's own fee on the burn, in basis points of it, on top of the forwarding fee. None when left out. */
  burnFeeBps?: number;
  /** Reasons not to lend right now, such as a price that cannot be trusted. */
  creditBlockers: string[];
  /** Null when the vault can't sell now. */
  sale: SaleMarket | null;
  /** Why it can't, when that isn't the vault's own code. */
  saleBlocker?: string;
}

export interface Plan {
  kind: PlanKind;
  feasible: boolean;
  /** Why it cannot be used. Empty when feasible. */
  reasons: string[];
  /** Stellar units. */
  cashUsed: bigint;
  borrowed: bigint;
  cashAfter: bigint;
  debtBefore: bigint;
  debtAfter: bigint;
  /** 7 decimals. Null when there is no debt, or when there is and the oracle has no price to measure it by. */
  healthBefore: bigint | null;
  healthAfter: bigint | null;
  /** The pool's variable rate after this borrow, a yearly fraction with 7 decimals. Not fixed. */
  borrowRate: bigint;
  /** What the new borrowing costs per day at that rate if nothing changes. An estimate, Stellar units. */
  dailyInterest: bigint;
  sold: PlannedSale | null;
  /**
   * What the sale gives up against the pool's own oracle price: the collateral's oracle value
   * less the USDC expected. Negative when the pair pays more than the oracle. Null while the
   * oracle has no price to compare with. Stellar units.
   */
  saleCost: bigint | null;
  /** Collateral of the sale's asset held before and after, in its smallest unit. */
  collateralBefore: bigint;
  collateralAfter: bigint;
  call:
    | { method: "pay_out" }
    | { method: "borrow_and_pay_out"; borrow: bigint }
    | { method: "sell_and_pay_out"; borrow: bigint; sale: PlannedSale };
}

export interface FundingPlan {
  /** What the vault burns, Stellar units. */
  burn: bigint;
  /** The most Circle may keep, Stellar units. */
  maxFee: bigint;
  /** CCTP units. The recipient gets at least this and at most `burn` when Circle charges less. */
  recipientGetsAtLeast: bigint;
  plans: Plan[];
  /** The first feasible plan in the owner's chosen order. Null when none can pay. */
  recommended: PlanKind | null;
}

/** The most Circle takes from a burn that has to deliver `net`, CCTP units: its forwarding fee, and its fee on the burn, which covers both. */
function circleFees(net: bigint, { forwardFee, burnFeeBps = 0 }: Situation): bigint {
  if (burnFeeBps >= 10_000) throw new RangeError(`a fee of ${burnFeeBps} basis points leaves nothing to deliver`);
  let fees = forwardFee;
  for (;;) {
    const needed = forwardFee + feeForBps(net + fees, burnFeeBps);
    if (needed <= fees) return fees;
    fees = needed;
  }
}

/** Plans one payment that must deliver at least `net` CCTP units to the recipient. */
export function planFunding(net: bigint, situation: Situation, constraints: Constraints): FundingPlan {
  if (net <= 0n) throw new Error("the amount must be positive");
  const maxFee = circleFees(net, situation) * STELLAR_UNITS_PER_CCTP_UNIT;
  const burn = net * STELLAR_UNITS_PER_CCTP_UNIT + maxFee;
  const usable = situation.cash > constraints.keepCash ? situation.cash - constraints.keepCash : 0n;

  const half = burn / 2n;
  const plans = [
    plan("cash", burn, 0n, 0n, situation, constraints),
    plan("cash_and_credit", burn, usable > 0n && usable < burn ? burn - usable : 0n, 0n, situation, constraints),
    plan("credit", burn, burn, 0n, situation, constraints),
    plan("sell", burn, 0n, burn, situation, constraints),
    plan("sell_and_credit", burn, half, burn - half, situation, constraints),
  ];
  const feasible = new Set(plans.filter((candidate) => candidate.feasible).map(({ kind }) => kind));
  const recommended = ORDER[constraints.objective].find((kind) => feasible.has(kind)) ?? null;
  return { burn, maxFee, recipientGetsAtLeast: net, plans, recommended };
}

/** Sizes a sale that returns at least `needed` USDC even if the price moves by the allowed slippage. */
function sizeSale({ asset, market, slippageBps }: SaleMarket, needed: bigint): PlannedSale | null {
  const target = ceilDiv(needed * BigInt(10_000 + slippageBps), 10_000n);
  const amount = amountInFor(market, target);
  if (amount === null) return null;
  return { asset, amount, expected: amountOut(market, amount), minimum: needed };
}

/** The sold collateral's value at the pool's oracle price, in Stellar USDC units, or null without a price. */
function oracleValue(pool: Pool, sale: PlannedSale, usdc: string): bigint | null {
  const assetPrice = pool.prices[sale.asset];
  const usdcPrice = pool.prices[usdc];
  if (!assetPrice || !usdcPrice) return null;
  const decimals = BigInt(reserveOf(pool, sale.asset).config.decimals);
  const usdcDecimals = BigInt(reserveOf(pool, usdc).config.decimals);
  return (sale.amount * assetPrice * 10n ** usdcDecimals) / (usdcPrice * 10n ** decimals);
}

function plan(kind: PlanKind, burn: bigint, borrowed: bigint, fromSale: bigint, situation: Situation, constraints: Constraints): Plan {
  const { pool, positions, usdc, cash } = situation;
  const cashUsed = burn - borrowed - fromSale;
  const debtBefore = debtIn(pool, positions, usdc);
  const healthBefore = health(pool, positions)?.factor ?? null;
  const saleAsset = situation.sale?.asset;
  const collateralBefore = saleAsset ? collateralIn(pool, positions, saleAsset) : 0n;
  const reasons: string[] = [];

  if (kind === "cash_and_credit" && borrowed === 0n) {
    const usable = cash > constraints.keepCash ? cash - constraints.keepCash : 0n;
    reasons.push(usable >= burn ? "cash covers it alone" : "there is no cash to put towards it");
  } else if (cashUsed > cash) reasons.push("the vault does not hold enough cash");
  else if (cash - cashUsed < constraints.keepCash) reasons.push("it would dip into the cash you keep back");

  let after = { pool, positions };
  let sold: PlannedSale | null = null;
  if (fromSale > 0n) {
    if (!situation.sale) reasons.push(situation.saleBlocker ?? "this vault can't sell its collateral");
    else if (constraints.objective === "keep_holdings") reasons.push("selling is off");
    else {
      sold = sizeSale(situation.sale, fromSale);
      if (!sold) reasons.push("the market is too thin to sell that much");
      else {
        const result = withdraw(pool, positions, sold.asset, sold.amount);
        if (result.refusal) reasons.push(result.refusal);
        after = result;
      }
    }
  }
  if (borrowed > 0n) {
    if (!constraints.allowBorrow) reasons.push("borrowing is off");
    reasons.push(...situation.creditBlockers);
    const result = borrow(after.pool, after.positions, usdc, borrowed);
    if (result.refusal) reasons.push(result.refusal);
    after = result;
  }

  const debtAfter = debtIn(after.pool, after.positions, usdc);
  const healthAfter = health(after.pool, after.positions)?.factor ?? null;
  if ((borrowed > 0n || sold) && healthAfter !== null && healthAfter < constraints.minHealth) {
    reasons.push("health would fall below your minimum");
  }
  if (borrowed > 0n && constraints.maxDebt !== null && debtAfter > constraints.maxDebt) {
    reasons.push("debt would pass your limit");
  }

  const soldValue = sold && oracleValue(pool, sold, usdc);
  const reserve = reserveOf(after.pool, usdc);
  const rate = borrowRate(reserve, utilization(reserve));
  return {
    kind,
    feasible: reasons.length === 0,
    reasons,
    cashUsed,
    borrowed,
    cashAfter: cash >= cashUsed ? cash - cashUsed + (sold ? sold.expected - sold.minimum : 0n) : 0n,
    debtBefore,
    debtAfter,
    healthBefore,
    healthAfter,
    borrowRate: rate,
    dailyInterest: ceilDiv(borrowed * rate, SCALAR_7 * DAYS_PER_YEAR),
    sold,
    saleCost: !sold ? 0n : soldValue === null ? null : soldValue - sold.expected,
    collateralBefore,
    collateralAfter: saleAsset ? collateralIn(after.pool, after.positions, saleAsset) : 0n,
    call: sold
      ? { method: "sell_and_pay_out", borrow: borrowed, sale: sold }
      : borrowed > 0n
        ? { method: "borrow_and_pay_out", borrow: borrowed }
        : { method: "pay_out" },
  };
}
