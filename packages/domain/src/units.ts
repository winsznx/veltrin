/** Exact decimal text for an integer amount, never through a float. */
export function formatUnits(units: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const sign = units < 0n ? "-" : "";
  const magnitude = units < 0n ? -units : units;
  const fraction = (magnitude % scale).toString().padStart(decimals, "0");
  return `${sign}${magnitude / scale}${decimals > 0 ? `.${fraction}` : ""}`;
}

/** Reads decimal text into integer units. Refuses more precision than `decimals`, signs and exponents. */
export function parseUnits(text: string, decimals: number): bigint {
  const match = /^(\d{1,20})(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`"${text}" is not a decimal amount`);
  const [, whole, fraction = ""] = match;
  if (fraction.length > decimals) throw new Error(`"${text}" has more than ${decimals} decimals`);
  return BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}
