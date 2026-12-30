import type { Receipt, TransferState } from "./api.ts";
import { money, short } from "./format.ts";

const ORDER: TransferState[] = ["SOURCE_SUBMITTING", "SOURCE_UNKNOWN", "ATTESTATION_PENDING", "ATTESTED", "DESTINATION_SUBMITTING", "DELIVERY_CONFIRMED", "ALLOCATING", "RECONCILED"];
/** How far along a state is, or -1 for one that stops a transfer. */
export const rank = (state: TransferState): number => ORDER.indexOf(state);

/** Receipts from before the API named the chain were all Base. */
export const BASE = { key: "base-sepolia", name: "Base Sepolia" };

interface Stage {
  label: string;
  detail: string;
  reached: TransferState;
}

const evmName = (receipt: Receipt): string => (receipt.chain ?? BASE).name.replace(/ Sepolia$/, "");

/** The stages a transfer goes through, each with the state that proves it. */
export function stages(receipt: Receipt): Stage[] {
  const out = receipt.direction === "out";
  const from = out ? "Stellar" : evmName(receipt);
  const to = out ? evmName(receipt) : "Stellar";
  const list: Stage[] = [
    { label: `Sent on ${from}`, detail: out ? "Your vault burned the USDC" : "The payer burned the USDC", reached: "ATTESTATION_PENDING" },
    { label: "Signed by Circle", detail: "Circle attested the burn", reached: "ATTESTED" },
    { label: `Delivered on ${to}`, detail: out ? "USDC minted to the recipient" : "USDC minted to the invoice's address", reached: "DELIVERY_CONFIRMED" },
  ];
  if (!out) list.push({ label: "Split", detail: "Debt repaid, reserve topped up, the rest to you", reached: "RECONCILED" });
  return list;
}

/** The receipt in one sentence. */
export function receiptHeadline(receipt: Receipt): string {
  const value = receipt.delivered ?? receipt.sent;
  const amountText = value ? `${money(value)} USDC` : "USDC";
  const evm = evmName(receipt);
  if (receipt.direction === "out") {
    const to = `${short(receipt.recipient)} on ${evm}`;
    if (receipt.funds === "not_sent") return "Nothing left the vault.";
    if (receipt.funds === "delivered") return `${amountText} delivered to ${to}.`;
    if (receipt.funds === "needs_attention") return `${amountText} to ${to} needs a look.`;
    return `${amountText} on its way to ${to}.`;
  }
  if (receipt.funds === "delivered") return `Got paid ${amountText} from ${evm}.`;
  if (receipt.funds === "needs_attention") return `A payment of ${amountText} from ${evm} needs a look.`;
  if (receipt.funds === "not_sent") return `That payment never left ${evm}.`;
  return `${amountText} on its way from ${evm}.`;
}

/** Every digit the contract moved, so the three parts visibly add up to what was received. */
export function exact(value: string): string {
  return money(value, Math.max(2, value.split(".")[1]?.length ?? 0));
}
