import { assetFromB, borrowRate, debtIn, freeToLend, health, maxBorrow, reserveOf, utilization, type Pool, type Positions } from "./blend.ts";

/** CCTP carries six decimals and Stellar USDC has seven, so a payout must be a multiple of ten units. */
const STELLAR_UNITS_PER_CCTP_UNIT = 10n;

export interface Holding {
  asset: string;
  /** Token units, at the asset's own decimals. */
  amount: bigint;
  decimals: number;
  /** The pool oracle's price, at `priceDecimals`. Null while the oracle has none. */
  price: bigint | null;
  /** What the pool counts it as worth before collateral factors, at `priceDecimals`. */
  value: bigint | null;
}

export interface Position {
  /** USDC in Stellar units. Cash excludes the reserve. */
  cash: bigint;
  reserve: bigint;
  debt: bigint;
  /** The most the pool would lend now while keeping health at `minHealth`, ignoring blockers. */
  credit: bigint;
  /** What the pool can still lend to everyone together, at its maximum utilization. */
  poolFree: bigint;
  /** What stops `credit` being higher: the pool has no more to lend, or the vault's collateral covers no more. */
  creditLimitedBy: "pool" | "collateral";
  /** Cash plus usable credit, rounded down to what CCTP can carry. Circle's fee for the payment comes out of it. */
  payUpTo: bigint;
  /** Seven decimals. Null when there is no debt, or when there is and the oracle has no price to measure it by. */
  health: bigint | null;
  minHealth: bigint;
  /** Yearly, seven decimals. */
  borrowRate: bigint;
  collateral: Holding[];
  /** Null while the oracle has no price for one of the holdings. */
  collateralValue: bigint | null;
  priceDecimals: number;
  creditBlockers: string[];
}

export interface Reading {
  pool: Pool;
  positions: Positions;
  usdc: string;
  cash: bigint;
  reserve: bigint;
  creditBlockers: string[];
}

/** One consistent view of a vault's money from a single reading of the pool and the vault. */
export function summarize(reading: Reading, minHealth: bigint): Position {
  const { pool, positions, usdc, cash, reserve, creditBlockers } = reading;
  const collateral: Holding[] = [];
  for (const entry of pool.reserves) {
    const bTokens = positions.collateral[String(entry.config.index)] ?? 0n;
    if (bTokens === 0n) continue;
    const amount = assetFromB(entry, bTokens);
    const price = pool.prices[entry.asset] ?? null;
    const value = price === null ? null : (amount * price) / 10n ** BigInt(entry.config.decimals);
    collateral.push({ asset: entry.asset, amount, decimals: entry.config.decimals, price, value });
  }
  const credit = collateral.length === 0 ? 0n : maxBorrow(pool, positions, usdc, minHealth);
  const poolFree = freeToLend(pool, usdc);
  const usable = creditBlockers.length === 0 ? credit : 0n;
  const spendable = cash + usable;
  const payUpTo = spendable - (spendable % STELLAR_UNITS_PER_CCTP_UNIT);
  const usdcReserve = reserveOf(pool, usdc);
  return {
    cash,
    reserve,
    debt: debtIn(pool, positions, usdc),
    credit,
    poolFree,
    creditLimitedBy: collateral.length > 0 && credit === poolFree ? "pool" : "collateral",
    payUpTo,
    health: health(pool, positions)?.factor ?? null,
    minHealth,
    borrowRate: borrowRate(usdcReserve, utilization(usdcReserve)),
    collateral,
    collateralValue: collateral.reduce<bigint | null>((sum, { value }) => (sum === null || value === null ? null : sum + value), 0n),
    priceDecimals: pool.priceDecimals,
    creditBlockers,
  };
}
