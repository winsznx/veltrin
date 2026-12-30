import { compare } from "../../lib/format.ts";

export const MAX_TITLE = 80;
export const AMOUNT = /^\d+(\.\d{1,6})?$/;

export interface Draft {
  title: string;
  amount: string;
  dueOn: string;
}

export type Problems = Partial<Record<keyof Draft, string>>;

export const today = (): string => new Date().toISOString().slice(0, 10);

export function check({ title, amount, dueOn }: Draft): Problems {
  const problems: Problems = {};
  const name = title.trim();
  if (name.length === 0) problems.title = "Give it a title the payer will recognise.";
  else if (name.length > MAX_TITLE) problems.title = `Keep it to ${MAX_TITLE} characters.`;
  if (!AMOUNT.test(amount.trim())) problems.amount = "Enter an amount like 25 or 12.50, with at most six decimals.";
  else if (compare(amount.trim(), "0") <= 0) problems.amount = "The amount has to be above zero.";
  else if (compare(amount.trim(), "1000000") > 0) problems.amount = "One invoice can ask for at most 1,000,000 USDC.";
  if (dueOn && dueOn < today()) problems.dueOn = "Pick today or a later date.";
  return problems;
}
