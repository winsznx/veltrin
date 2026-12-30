import { isAddress } from "viem";
import { compare } from "../../lib/format.ts";

export const CADENCE: { days: number; label: string }[] = [
  { days: 7, label: "Weekly" },
  { days: 14, label: "Every two weeks" },
  { days: 30, label: "Every 30 days" },
  { days: 1, label: "Daily" },
];
const AMOUNT = /^\d+(\.\d{1,6})?$/;

export const cadence = (days: number): string => CADENCE.find((entry) => entry.days === days)?.label.toLowerCase() ?? `every ${days} days`;
export const todayUtc = (): string => new Date().toISOString().slice(0, 10);

export interface Draft {
  destination: string;
  recipient: string;
  amount: string;
  everyDays: number;
  startsOn: string;
  endsOn: string;
  maxTotal: string;
  memo: string;
  allowCredit: boolean;
  /** The most a run may let Circle keep, for a passkey account's rule. */
  feeCap: string;
}

export function readDraft(draft: Draft): string | null {
  const recipient = draft.recipient.trim();
  if (!isAddress(recipient, { strict: false })) return "Enter the recipient's address. It starts with 0x and has 40 more characters.";
  const mixed = /[a-f]/.test(recipient.slice(2)) && /[A-F]/.test(recipient.slice(2));
  if (mixed && !isAddress(recipient)) return "The capital letters don't match this address's checksum. Copy it again in full.";
  if (!AMOUNT.test(draft.amount.trim()) || compare(draft.amount.trim(), "0") <= 0) return "Enter what each run pays, like 25 or 12.50.";
  if (!AMOUNT.test(draft.maxTotal.trim()) || compare(draft.maxTotal.trim(), draft.amount.trim()) < 0) return "The limit has to cover at least one run.";
  if (!AMOUNT.test(draft.feeCap.trim())) return "Enter the most each run may pay Circle in fees, like 0.50.";
  if (draft.memo.trim() === "") return "Say what the payments are for, such as the invoice they pay.";
  if (draft.endsOn !== "" && draft.endsOn < draft.startsOn) return "The last run can't come before the first.";
  return null;
}
