import { SCALAR_7, borrow, borrowRate, ceilDiv, debtIn, health, utilization, reserveOf, type Pool, type Positions } from "./blend.ts";

/** Stellar USDC has seven decimals and CCTP six, so a burn must be a multiple of ten Stellar units. */
const STELLAR_UNITS_PER_CCTP_UNIT = 10n;
const DAYS_PER_YEAR = 365n;

export type PlanKind = "cash" | "cash_and_credit" | "credit";

/**
 * - `lowest_cost`: spend cash before borrowing, since cash carries no interest.
 * - `keep_cash`: borrow first and leave cash where it is.
 * - `no_debt`: never borrow.
 */
export type Objective = "lowest_cost" | "keep_cash" | "no_debt";

const ORDER: Record<Objective, PlanKind[]> = {
  lowest_cost: ["cash", "cash_and_credit", "credit"],
  keep_cash: ["credit", "cash_and_credit", "cash"],
  no_debt: ["cash"],
};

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
  /** Reasons not to lend right now, such as a price that cannot be trusted. */
  creditBlockers: string[];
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
  /** 7 decimals. Null when there is no debt. */
  healthBefore: bigint | null;
  healthAfter: bigint | null;
  /** The pool's variable rate after this borrow, a yearly fraction with 7 decimals. Not fixed. */
  borrowRate: bigint;
  /** What the new borrowing costs per day at that rate if nothing changes. An estimate, Stellar units. */
  dailyInterest: bigint;
  call: { method: "pay_out" } | { method: "borrow_and_pay_out"; borrow: bigint };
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

/** Plans one payment that must deliver at least `net` CCTP units to the recipient. */
export function planFunding(net: bigint, situation: Situation, constraints: Constraints): FundingPlan {
  if (net <= 0n) throw new Error("the amount must be positive");
  const maxFee = situation.forwardFee * STELLAR_UNITS_PER_CCTP_UNIT;
  const burn = net * STELLAR_UNITS_PER_CCTP_UNIT + maxFee;
  const usable = situation.cash > constraints.keepCash ? situation.cash - constraints.keepCash : 0n;

  const plans = [
    plan("cash", burn, 0n, situation, constraints),
    plan("cash_and_credit", burn, usable > 0n && usable < burn ? burn - usable : 0n, situation, constraints),
    plan("credit", burn, burn, situation, constraints),
  ];
  const feasible = new Set(plans.filter((candidate) => candidate.feasible).map(({ kind }) => kind));
  const recommended = ORDER[constraints.objective].find((kind) => feasible.has(kind)) ?? null;
  return { burn, maxFee, recipientGetsAtLeast: net, plans, recommended };
}

function plan(kind: PlanKind, burn: bigint, borrowed: bigint, situation: Situation, constraints: Constraints): Plan {
  const { pool, positions, usdc, cash } = situation;
  const cashUsed = burn - borrowed;
  const debtBefore = debtIn(pool, positions, usdc);
  const healthBefore = health(pool, positions).factor;
  const reasons: string[] = [];

  if (kind === "cash_and_credit" && borrowed === 0n) {
    const usable = cash > constraints.keepCash ? cash - constraints.keepCash : 0n;
    reasons.push(usable >= burn ? "cash covers it alone" : "there is no cash to put towards it");
  } else if (cashUsed > cash) reasons.push("the vault does not hold enough cash");
  else if (cash - cashUsed < constraints.keepCash) reasons.push("it would dip into the cash you keep back");

  let after = { pool, positions };
  if (borrowed > 0n) {
    if (!constraints.allowBorrow) reasons.push("borrowing is off");
    reasons.push(...situation.creditBlockers);
    const result = borrow(pool, positions, usdc, borrowed);
    if (result.refusal) reasons.push(result.refusal);
    after = result;
  }

  const debtAfter = debtIn(after.pool, after.positions, usdc);
  const healthAfter = health(after.pool, after.positions).factor;
  if (borrowed > 0n && healthAfter !== null && healthAfter < constraints.minHealth) {
    reasons.push("health would fall below your minimum");
  }
  if (borrowed > 0n && constraints.maxDebt !== null && debtAfter > constraints.maxDebt) {
    reasons.push("debt would pass your limit");
  }

  const reserve = reserveOf(after.pool, usdc);
  const rate = borrowRate(reserve, utilization(reserve));
  return {
    kind,
    feasible: reasons.length === 0,
    reasons,
    cashUsed,
    borrowed,
    cashAfter: cash >= cashUsed ? cash - cashUsed : 0n,
    debtBefore,
    debtAfter,
    healthBefore,
    healthAfter,
    borrowRate: rate,
    dailyInterest: ceilDiv(borrowed * rate, SCALAR_7 * DAYS_PER_YEAR),
    call: borrowed > 0n ? { method: "borrow_and_pay_out", borrow: borrowed } : { method: "pay_out" },
  };
}
