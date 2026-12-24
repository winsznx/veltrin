import { ceilDiv } from "./blend.ts";

/** One constant-product pair, as Soroswap's `get_reserves` reports it, oriented for a sale. */
export interface Market {
  /** The asset being sold, in its smallest unit. */
  reserveIn: bigint;
  /** The asset received, in its smallest unit. */
  reserveOut: bigint;
}

const FEE_PER_MILLE = 3n;
const PER_MILLE = 1_000n;

/** What selling `amountIn` returns, exactly as Soroswap's `get_amount_out` computes it. */
export function amountOut({ reserveIn, reserveOut }: Market, amountIn: bigint): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const lessFee = amountIn - ceilDiv(amountIn * FEE_PER_MILLE, PER_MILLE);
  return (lessFee * reserveOut) / (reserveIn + lessFee);
}

/** The least that must be sold to receive `out`, as Soroswap's `get_amount_in` computes it. Null if the pair can't pay that much. */
export function amountInFor({ reserveIn, reserveOut }: Market, out: bigint): bigint | null {
  if (out <= 0n || reserveIn <= 0n || out >= reserveOut) return null;
  return ceilDiv(reserveIn * out * PER_MILLE, (reserveOut - out) * (PER_MILLE - FEE_PER_MILLE)) + 1n;
}
