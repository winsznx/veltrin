/**
 * Blend v2.1 pool arithmetic, the same code its v2 pools run, rounding in the same direction as the pool contract at every step,
 * so that a preview agrees with what the pool will accept.
 */

export const SCALAR_7 = 10_000_000n;
export const SCALAR_12 = 1_000_000_000_000n;
const SECONDS_PER_YEAR = 31_536_000n;
const UTIL_KINK = 9_500_000n;
const UTIL_ABOVE_KINK = 500_000n;

/** The pool refuses any change that leaves a borrower below this health factor (7 decimals). */
export const POOL_MIN_HEALTH = 10_000_100n;
/** Pool statuses above this refuse new borrowing. */
const LAST_BORROWING_STATUS = 1;

export interface ReserveConfig {
  index: number;
  decimals: number;
  c_factor: number;
  l_factor: number;
  util: number;
  max_util: number;
  r_base: number;
  r_one: number;
  r_two: number;
  r_three: number;
  enabled: boolean;
}

export interface ReserveData {
  d_rate: bigint;
  b_rate: bigint;
  ir_mod: bigint;
  b_supply: bigint;
  d_supply: bigint;
  last_time: bigint;
}

export interface Reserve {
  asset: string;
  config: ReserveConfig;
  data: ReserveData;
}

export interface Pool {
  status: number;
  minCollateral: bigint;
  reserves: Reserve[];
  /** Oracle price of each asset in the pool's base unit. */
  prices: Record<string, bigint>;
  priceDecimals: number;
}

/** Token balances keyed by reserve index, as the pool's `get_positions` reports them. */
export interface Positions {
  collateral: Record<string, bigint>;
  liabilities: Record<string, bigint>;
}

const mulFloor = (x: bigint, y: bigint, denominator: bigint) => (x * y) / denominator;
const mulCeil = (x: bigint, y: bigint, denominator: bigint) => ceilDiv(x * y, denominator);
const divFloor = (x: bigint, y: bigint, denominator: bigint) => (x * denominator) / y;
const divCeil = (x: bigint, y: bigint, denominator: bigint) => ceilDiv(x * denominator, y);

/** Rounds up. Every amount here is non-negative. */
export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

export const assetFromD = ({ data }: Reserve, dTokens: bigint) => mulCeil(dTokens, data.d_rate, SCALAR_12);
export const assetFromB = ({ data }: Reserve, bTokens: bigint) => mulFloor(bTokens, data.b_rate, SCALAR_12);

export function utilization(reserve: Reserve): bigint {
  const liabilities = assetFromD(reserve, reserve.data.d_supply);
  const supply = assetFromB(reserve, reserve.data.b_supply);
  if (liabilities === 0n) return 0n;
  if (liabilities >= supply) return SCALAR_7;
  return divCeil(liabilities, supply, SCALAR_7);
}

/** The variable borrow rate at a given utilization, as a yearly fraction with 7 decimals. */
export function borrowRate({ config, data }: Reserve, util: bigint): bigint {
  const target = BigInt(config.util);
  const [base, one, two, three] = [config.r_base, config.r_one, config.r_two, config.r_three].map(BigInt) as [
    bigint,
    bigint,
    bigint,
    bigint,
  ];
  if (util <= target) {
    const scaled = divCeil(util, target, SCALAR_7);
    return mulCeil(mulCeil(scaled, one, SCALAR_7) + base, data.ir_mod, SCALAR_7);
  }
  if (util <= UTIL_KINK) {
    const scaled = divCeil(util - target, UTIL_KINK - target, SCALAR_7);
    return mulCeil(mulCeil(scaled, two, SCALAR_7) + one + base, data.ir_mod, SCALAR_7);
  }
  const scaled = divCeil(util - UTIL_KINK, UTIL_ABOVE_KINK, SCALAR_7);
  return mulCeil(scaled, three, SCALAR_7) + mulCeil(data.ir_mod, two + one + base, SCALAR_7);
}

/**
 * Brings the debt rate up to `now`, as the pool does before any action. Collateral growth is
 * left out, which can only understate health.
 */
export function accrue(reserve: Reserve, now: bigint): Reserve {
  const elapsed = now - reserve.data.last_time;
  const util = utilization(reserve);
  if (elapsed <= 0n || reserve.data.b_supply === 0n || util === 0n) return reserve;
  const timeWeight = (elapsed * SCALAR_12) / SECONDS_PER_YEAR;
  const accrual = SCALAR_12 + mulCeil(timeWeight, borrowRate(reserve, util), SCALAR_7);
  return { ...reserve, data: { ...reserve.data, d_rate: mulCeil(accrual, reserve.data.d_rate, SCALAR_12), last_time: now } };
}

export function reserveOf(pool: Pool, asset: string): Reserve {
  const reserve = pool.reserves.find((candidate) => candidate.asset === asset);
  if (!reserve) throw new Error(`the pool has no reserve for ${asset}`);
  return reserve;
}

export interface Health {
  /** Collateral after collateral factors, in the oracle's base unit. */
  collateral: bigint;
  /** Liabilities after liability factors, in the oracle's base unit. */
  liabilities: bigint;
  /** Effective collateral over effective liabilities, 7 decimals. Null when there is no debt. */
  factor: bigint | null;
}

/** Null when the oracle has no price for something the position holds or owes, so nothing can be measured. */
export function health(pool: Pool, positions: Positions): Health | null {
  let collateral = 0n;
  let liabilities = 0n;
  for (const reserve of pool.reserves) {
    const key = String(reserve.config.index);
    const bTokens = positions.collateral[key] ?? 0n;
    const dTokens = positions.liabilities[key] ?? 0n;
    if (bTokens === 0n && dTokens === 0n) continue;
    const price = pool.prices[reserve.asset];
    if (price === undefined || price <= 0n) return null;
    const scalar = 10n ** BigInt(reserve.config.decimals);
    if (bTokens > 0n) {
      const effective = mulFloor(assetFromB(reserve, bTokens), BigInt(reserve.config.c_factor), SCALAR_7);
      collateral += mulFloor(price, effective, scalar);
    }
    if (dTokens > 0n) {
      const effective = divCeil(assetFromD(reserve, dTokens), BigInt(reserve.config.l_factor), SCALAR_7);
      liabilities += mulCeil(price, effective, scalar);
    }
  }
  const oracleScalar = 10n ** BigInt(pool.priceDecimals);
  // The pool compares the ratio at the oracle's precision. This restates it with 7 decimals.
  const factor = liabilities === 0n ? null : (divFloor(collateral, liabilities, oracleScalar) * SCALAR_7) / oracleScalar;
  return { collateral, liabilities, factor };
}

const owes = ({ liabilities }: Positions): boolean => Object.values(liabilities).some((dTokens) => dTokens > 0n);

/** What the vault owes in `asset`, rounded up as the pool rounds it. */
export function debtIn(pool: Pool, positions: Positions, asset: string): bigint {
  const reserve = reserveOf(pool, asset);
  return assetFromD(reserve, positions.liabilities[String(reserve.config.index)] ?? 0n);
}

/** The pool refuses a borrow that leaves more of the reserve lent out than its maximum utilization. */
function isOverlent(reserve: Reserve): boolean {
  const util = utilization(reserve);
  return util >= SCALAR_7 || util > BigInt(reserve.config.max_util);
}

/** The largest amount `fits` accepts, where everything under an accepted amount is accepted too. */
function largest(fits: (amount: bigint) => boolean): bigint {
  if (!fits(1n)) return 0n;
  let low = 1n;
  let high = 2n;
  while (fits(high)) high *= 2n;
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}

/** What the pool can still lend of `asset` to everyone together, up to its maximum utilization. */
export function freeToLend(pool: Pool, asset: string): bigint {
  const reserve = reserveOf(pool, asset);
  const { data } = reserve;
  return largest((amount) => !isOverlent({ ...reserve, data: { ...data, d_supply: data.d_supply + divCeil(amount, data.d_rate, SCALAR_12) } }));
}

export interface Borrowed {
  pool: Pool;
  positions: Positions;
  /** Why the pool would refuse this borrow, if it would. */
  refusal: string | null;
}

/** Applies a borrow the way the pool's `submit` does and reports whether the pool would accept it. */
export function borrow(pool: Pool, positions: Positions, asset: string, amount: bigint): Borrowed {
  const reserve = reserveOf(pool, asset);
  const key = String(reserve.config.index);
  const dTokens = divCeil(amount, reserve.data.d_rate, SCALAR_12);
  const after: Reserve = { ...reserve, data: { ...reserve.data, d_supply: reserve.data.d_supply + dTokens } };
  const nextPool = { ...pool, reserves: pool.reserves.map((each) => (each.asset === asset ? after : each)) };
  const nextPositions = {
    collateral: positions.collateral,
    liabilities: { ...positions.liabilities, [key]: (positions.liabilities[key] ?? 0n) + dTokens },
  };
  const refuse = (refusal: string): Borrowed => ({ pool: nextPool, positions: nextPositions, refusal });

  if (pool.status > LAST_BORROWING_STATUS) return refuse("the pool is not accepting new borrowing");
  if (!reserve.config.enabled) return refuse("the pool has disabled borrowing for this asset");
  if (isOverlent(after)) return refuse("the pool has too little left to lend");
  const measured = health(nextPool, nextPositions);
  if (!measured) return refuse("the pool has no price for the collateral right now, so it can't lend against it");
  const { collateral } = measured;
  if (isBelow(nextPool, nextPositions, POOL_MIN_HEALTH)) return refuse("the collateral is too small");
  if (collateral < pool.minCollateral) return refuse("the collateral is below the pool's minimum");
  return { pool: nextPool, positions: nextPositions, refusal: null };
}

/** Collateral the vault holds in `asset`, in the asset's smallest unit, rounded down as the pool rounds it. */
export function collateralIn(pool: Pool, positions: Positions, asset: string): bigint {
  const reserve = reserveOf(pool, asset);
  return assetFromB(reserve, positions.collateral[String(reserve.config.index)] ?? 0n);
}

/** Applies a collateral withdrawal the way the pool's `submit` does and reports whether the pool would accept it. */
export function withdraw(pool: Pool, positions: Positions, asset: string, amount: bigint): Borrowed {
  const reserve = reserveOf(pool, asset);
  const key = String(reserve.config.index);
  const held = positions.collateral[key] ?? 0n;
  const bTokens = divCeil(amount, reserve.data.b_rate, SCALAR_12);
  const remaining = held > bTokens ? held - bTokens : 0n;
  const after: Reserve = { ...reserve, data: { ...reserve.data, b_supply: reserve.data.b_supply - (held - remaining) } };
  const nextPool = { ...pool, reserves: pool.reserves.map((each) => (each.asset === asset ? after : each)) };
  const nextPositions = { collateral: { ...positions.collateral, [key]: remaining }, liabilities: positions.liabilities };
  const refuse = (refusal: string): Borrowed => ({ pool: nextPool, positions: nextPositions, refusal });

  if (bTokens > held) return refuse("the vault holds less collateral than that");
  if (utilization(after) >= SCALAR_7) return refuse("the pool has too little left to pay out that collateral");
  if (owes(nextPositions) && !health(nextPool, nextPositions)) return refuse("the pool has no price for the collateral right now, so it can't release any while there's debt");
  if (isBelow(nextPool, nextPositions, POOL_MIN_HEALTH)) return refuse("the remaining collateral would not cover the debt");
  return { pool: nextPool, positions: nextPositions, refusal: null };
}

/**
 * The pool's own test, done at the oracle's precision rather than on the rounded factor. A position
 * with no debt passes without a price, and one with debt never does.
 */
export function isBelow(pool: Pool, positions: Positions, minimum: bigint): boolean {
  if (!owes(positions)) return false;
  const measured = health(pool, positions);
  if (!measured) return true;
  const { collateral, liabilities } = measured;
  const oracleScalar = 10n ** BigInt(pool.priceDecimals);
  return divFloor(collateral, liabilities, oracleScalar) < mulFloor(oracleScalar, minimum, SCALAR_7);
}

/** The most that can be borrowed while staying at or above `minimum` health and inside the pool's limits. */
export function maxBorrow(pool: Pool, positions: Positions, asset: string, minimum: bigint): bigint {
  return largest((amount) => {
    const result = borrow(pool, positions, asset, amount);
    return result.refusal === null && !isBelow(result.pool, result.positions, minimum);
  });
}

/** The pool as it will stand at `now`, once its debt rates have accrued. */
export const accrueAll = (pool: Pool, now: bigint): Pool => ({
  ...pool,
  reserves: pool.reserves.map((reserve) => accrue(reserve, now)),
});
