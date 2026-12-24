import { BadgeCheck, CircleAlert, CircleCheck, CircleX, Hourglass, LoaderCircle, Split, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { FundsState, InvoiceStatus, TransferState } from "../lib/api.ts";

export type Tone = "done" | "moving" | "split" | "warn" | "signal";

const TONE_ICON: Record<Tone, LucideIcon> = { done: CircleCheck, moving: Hourglass, split: Split, warn: CircleAlert, signal: BadgeCheck };

/** A status that reads without colour: an icon, a word, then the tint. */
export function Pill({ tone, children, icon }: { tone: Tone; children: ReactNode; icon?: LucideIcon }): ReactNode {
  const Icon = icon ?? TONE_ICON[tone];
  return (
    <span className={`pill pill-${tone}`}>
      <Icon className="i" aria-hidden="true" />
      {children}
    </span>
  );
}

const TRANSFER: Record<TransferState, { tone: Tone; label: string; icon?: LucideIcon }> = {
  SOURCE_SUBMITTING: { tone: "moving", label: "Sending", icon: LoaderCircle },
  SOURCE_UNKNOWN: { tone: "moving", label: "Checking it landed", icon: LoaderCircle },
  SOURCE_REJECTED: { tone: "warn", label: "Not sent", icon: CircleX },
  ATTESTATION_PENDING: { tone: "moving", label: "Waiting for Circle" },
  ATTESTED: { tone: "moving", label: "Signed by Circle" },
  DESTINATION_SUBMITTING: { tone: "moving", label: "Delivering" },
  DELIVERY_CONFIRMED: { tone: "done", label: "Delivered" },
  ALLOCATING: { tone: "split", label: "Splitting by your rule" },
  RECONCILED: { tone: "done", label: "Settled" },
  ACTION_REQUIRED: { tone: "warn", label: "Needs a look" },
};

export function TransferPill({ state, direction }: { state: TransferState; direction?: "in" | "out" }): ReactNode {
  const entry = TRANSFER[state];
  const label = state === "RECONCILED" && direction === "in" ? "Split by your rule" : state === "RECONCILED" ? "Delivered" : entry.label;
  return (
    <Pill tone={state === "RECONCILED" && direction === "in" ? "split" : entry.tone} icon={state === "RECONCILED" && direction === "in" ? Split : entry.icon}>
      {label}
    </Pill>
  );
}

export const FUNDS_LABEL: Record<FundsState, string> = {
  unconfirmed: "Not confirmed yet",
  not_sent: "Not sent, nothing left the vault",
  in_transit: "On its way",
  delivered: "Delivered",
  needs_attention: "Needs a look",
};

const INVOICE: Record<InvoiceStatus, { tone: Tone; label: string }> = {
  not_open: { tone: "warn", label: "Not open yet" },
  open: { tone: "signal", label: "Open" },
  paying: { tone: "moving", label: "Payment on its way" },
  partly_paid: { tone: "split", label: "Partly paid" },
  paid: { tone: "done", label: "Paid" },
};

export function InvoicePill({ status }: { status: InvoiceStatus }): ReactNode {
  const { tone, label } = INVOICE[status];
  return <Pill tone={tone}>{label}</Pill>;
}
