import type { Invoice } from "./api.ts";
import { compare, money } from "./format.ts";

/** Why the demo payer can't pay this invoice now, or null when it can. */
export function demoBlocker(invoice: Invoice, perPayment: string, leftToday: string, available: boolean): string | null {
  if (invoice.status === "paid") return "This invoice is already paid.";
  if (invoice.status === "not_open") return "The invoice has to be open before anyone can pay it.";
  if (invoice.status === "paying") return "A payment is already on its way. Wait for it to land before sending more.";
  if (!available) return "The demo payer isn't running on this server. Pay from a Base wallet instead.";
  if (compare(invoice.amount, perPayment) > 0) return `The demo payer sends at most ${money(perPayment)} USDC. Make an invoice for less to try it.`;
  if (compare(invoice.amount, leftToday) > 0) return `The demo payer has ${money(leftToday)} USDC of test funds left today. Try a smaller invoice or come back tomorrow.`;
  return null;
}
