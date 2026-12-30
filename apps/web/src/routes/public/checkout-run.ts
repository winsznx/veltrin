import { api, ApiError, type Chain, type Invoice } from "../../lib/api.ts";
import type { HelpLink } from "../../lib/evm.ts";

export type StepId = "connect" | "network" | "balance" | "approve" | "burn" | "report";
export const steps = (source: Chain): { id: StepId; label: string }[] => [
  { id: "connect", label: "Connect your wallet" },
  { id: "network", label: `Switch to ${source.name}` },
  { id: "balance", label: "Check your USDC and gas" },
  { id: "approve", label: "Allow Circle to move the USDC" },
  { id: "burn", label: "Send it to the vault" },
  { id: "report", label: "Tell Veltrin to track it" },
];

export interface Run {
  at: StepId | "done";
  failed: boolean;
  error: string | null;
  help: HelpLink | null;
  account: string | null;
  approve: `0x${string}` | null;
  burn: `0x${string}` | null;
  transfer: string | null;
  /** How long the API expects delivery to take, once it has built the calls. */
  landsIn: string | null;
}

export const START: Run = { at: "connect", failed: false, error: null, help: null, account: null, approve: null, burn: null, transfer: null, landsIn: null };
const REPORT_TRIES = 6;
const REPORT_GAP_MS = 3_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The source chain may not have shown the burn to Veltrin's node yet, so a "not confirmed" answer is tried again. */
export async function report(id: string, source: Chain, sourceTx: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { transfer } = await api.post<{ transfer: string }>(`/invoices/${id}/payments`, { sourceTx, chain: source.key });
      return transfer;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409) || attempt >= REPORT_TRIES) throw error;
      await wait(REPORT_GAP_MS);
    }
  }
}

/** Why an invoice can't be paid from this page now, or null when it can. */
export function blockerFor(invoice: Invoice): string | null {
  if (invoice.status === "not_open") return "The owner hasn't opened this invoice yet, so its address can't receive money. Ask them to open it, then come back.";
  if (invoice.status === "paid") return "This invoice is already paid.";
  if (invoice.status === "paying") return "A payment is already on its way. Wait for it to land before sending more.";
  return null;
}

export const checkoutPath = (invoice: string, source: Chain): string => `/invoices/${invoice}/checkout?from=${source.key}`;
