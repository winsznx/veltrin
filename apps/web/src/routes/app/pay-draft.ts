import { getAddress, isAddress } from "viem";
import type { Chain } from "../../lib/api.ts";
import { compare } from "../../lib/format.ts";

type Objective = "lowest_cost" | "keep_cash" | "no_debt" | "keep_holdings";

export interface Draft {
  destination: string;
  recipient: string;
  amount: string;
  allowBorrow: boolean;
  objective: Objective;
  keepCash: string;
  minHealth: string;
}

export const EMPTY: Draft = { destination: "base-sepolia", recipient: "", amount: "", allowBorrow: true, objective: "lowest_cost", keepCash: "0", minHealth: "1.25" };
export const OBJECTIVES: { id: Objective; label: string }[] = [
  { id: "lowest_cost", label: "Lowest cost" },
  { id: "keep_cash", label: "Keep cash" },
  { id: "no_debt", label: "No new debt" },
  { id: "keep_holdings", label: "Keep what I hold" },
];
const AMOUNT = /^\d+(\.\d{1,6})?$/;
export const STELLAR_AMOUNT = /^\d+(\.\d{1,7})?$/;

export function readRecipient(input: string): { address: string | null; error: string | null } {
  const value = input.trim();
  if (value === "") return { address: null, error: "Enter the recipient's address." };
  if (!isAddress(value, { strict: false })) return { address: null, error: "That isn't an EVM address. It starts with 0x and has 40 more characters." };
  const mixed = /[a-f]/.test(value.slice(2)) && /[A-F]/.test(value.slice(2));
  if (mixed && !isAddress(value)) return { address: null, error: "The capital letters don't match this address's checksum. Copy it again in full." };
  return { address: getAddress(value), error: null };
}

export function readAmount(value: string): string | null {
  if (value.trim() === "") return "Enter how much the recipient gets.";
  if (!AMOUNT.test(value.trim())) return "Use a number with at most 6 decimals, like 60 or 12.50.";
  if (compare(value.trim(), "0") <= 0) return "The amount has to be above zero.";
  if (compare(value.trim(), "1000000") > 0) return "One payment can be at most 1,000,000 USDC.";
  return null;
}

/** "Base, Ethereum, Arbitrum or Polygon PoS Amoy", from the chains a payout has been proven on. */
export function chainList(chains: Chain[]): string {
  const names = chains.map(({ name }) => name.replace(/ Sepolia$/, ""));
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

export const trimZeros = (value: string): string => (value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value);
