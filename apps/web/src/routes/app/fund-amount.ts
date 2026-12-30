import { compare, isPositive, money } from "../../lib/format.ts";

const DECIMAL = /^\d+(\.\d{1,7})?$/;

/** Reads a typed amount the way the vault will: up to seven decimals, above zero, within what is there. */
export function readAmount(text: string, max: string | null, unit: string): { value: string } | { error: string } {
  const value = text.trim().replace(/,/g, "");
  if (value === "") return { error: "Enter an amount." };
  if (!DECIMAL.test(value)) return { error: "Use a number with up to 7 decimal places, like 25 or 12.5." };
  if (!isPositive(value)) return { error: "The amount has to be above zero." };
  if (max !== null && compare(value, max) > 0) return { error: `That's more than the ${money(max)} ${unit} available.` };
  return { value };
}
