import type { Rule } from "./api.ts";
import { toUnits } from "./format.ts";

const BASIS_POINTS = 10_000n;
const PLACES = 7;

export interface Split {
  received: bigint;
  share: bigint;
  repaid: bigint;
  reserved: bigint;
  released: bigint;
}

/** Whether the rule can repay anything. A cap of zero stops every repayment, whatever the share. */
export const repaysDebt = (rule: Rule | null): boolean => rule !== null && rule.repayBps > 0 && toUnits(rule.maxRepay, PLACES) > 0n;

function minimum(...values: bigint[]): bigint {
  return values.reduce((low, value) => (value < low ? value : low));
}

/** The contract's own arithmetic: each share is cut down to whole units, and repayment stops at the cap and the debt. */
export function splitOf(received: bigint, rule: Rule, debt: bigint): Split {
  const share = (received * BigInt(rule.repayBps)) / BASIS_POINTS;
  const repaid = minimum(share, toUnits(rule.maxRepay, PLACES), debt > 0n ? debt : 0n);
  const reserved = (received * BigInt(rule.reserveBps)) / BASIS_POINTS;
  return { received, share, repaid, reserved, released: received - repaid - reserved };
}
