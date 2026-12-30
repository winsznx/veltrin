import { fromUnits, toUnits } from "./format.ts";

const PLACES = 7;
/** Covers the interest between this page's reading and the ledger that runs the repayment, however long signing takes. */
const ROOM_DIVISOR = 100n;
const LEAST_ROOM = 100_000n;
/** The page reads the debt again while the owner types, so an amount this close to it was meant to clear it. */
const SAME_DEBT_DIVISOR = 1_000n;

/**
 * What to ask the vault to repay for a typed amount. Asked for exactly the debt on screen, the vault
 * leaves the interest that builds while the owner signs, and the pool won't release the last of the
 * collateral over it. The vault takes no more than it owes, so clearing the debt asks for a little
 * over it, unless the cash couldn't cover that.
 */
export function repayRequest(typed: string, debt: string, cash: string): string {
  const owed = toUnits(debt, PLACES);
  if (toUnits(typed, PLACES) < owed - owed / SAME_DEBT_DIVISOR) return typed;
  const room = owed / ROOM_DIVISOR > LEAST_ROOM ? owed / ROOM_DIVISOR : LEAST_ROOM;
  const asked = owed + room;
  return toUnits(cash, PLACES) >= asked ? fromUnits(asked.toString(), PLACES) : typed;
}
