/** How long CCTP waits on the source chain before attesting a burn. */
export const FINALITY = {
  fast: { threshold: 1000 },
  standard: { threshold: 2000 },
} as const;

export type Speed = keyof typeof FINALITY;

/** Incoming payments settle in seconds for a fee near one basis point. Standard is free but takes minutes. */
export const DEFAULT_INBOUND_SPEED: Speed = "fast";

const FEE_DENOMINATOR = 10_000_000n;
const FEE_PRECISION = 1_000;

/** Circle quotes the fee in possibly fractional basis points. Rounds up so a burn is never under-funded. */
export function feeForBps(amount: bigint, bps: number): bigint {
  const scaled = BigInt(Math.ceil(bps * FEE_PRECISION));
  return (amount * scaled + FEE_DENOMINATOR - 1n) / FEE_DENOMINATOR;
}
