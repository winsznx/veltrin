import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Eye, HandCoins, Split } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { api, type Invoice, type Rule } from "../lib/api.ts";
import { compare, day, money, owed, percent } from "../lib/format.ts";
import { useStatus } from "../lib/queries.ts";
import { InlineError, Skeleton } from "./states.tsx";
import { FUNDS_LABEL, Pill, TransferPill } from "./status.tsx";
import { useTimeZone } from "../lib/time-zone.tsx";

/** How the vault splits each payment that lands, from the rule as it stands on chain. */
export function SplitCard({ rule, paused }: { rule: Rule | null; paused: boolean }): ReactNode {
  if (!rule) {
    return (
      <div className="aside-card split-card">
        <h2>No rule yet</h2>
        <p>Until there's a rule, income waits at its invoice address and nothing is split between your debt, a reserve and you.</p>
        <Link className="link" to="/app/rules">
          Set your rule
          <ChevronRight className="i" aria-hidden="true" />
        </Link>
      </div>
    );
  }
  const spend = 10_000 - rule.repayBps - rule.reserveBps;
  return (
    <div className="aside-card split-card">
      <h2>How each payment you get splits</h2>
      <div className="split-bar" style={{ gridTemplateColumns: `${rule.repayBps || 1}fr ${rule.reserveBps || 1}fr ${spend || 1}fr`, height: 8 }}>
        <span className="tone-1" />
        <span className="tone-2" />
        <span className="tone-3" />
      </div>
      <div className="split-rows">
        <div>
          <i className="tone-1" />
          <span>Repays your debt</span>
          <b>{percent(rule.repayBps)}</b>
        </div>
        <div>
          <i className="tone-2" />
          <span>Kept as reserve</span>
          <b>{percent(rule.reserveBps)}</b>
        </div>
        <div>
          <i className="tone-3" />
          <span>Released to you</span>
          <b>{percent(spend)}</b>
        </div>
      </div>
      <p>At most {owed(rule.maxRepay)} USDC of one payment goes to debt. Repayment never exceeds what you owe.</p>
      {paused && <Pill tone="warn">Paused: income waits in the vault</Pill>}
      <Link className="link" to="/app/rules">
        Change your rule
        <ChevronRight className="i" aria-hidden="true" />
      </Link>
    </div>
  );
}

export function InvoiceProgress({ invoice }: { invoice: Invoice }): ReactNode {
  const share = Math.min(100, (Number(invoice.received) / Number(invoice.amount)) * 100);
  const left = compare(invoice.amount, invoice.received) > 0 ? (Number(invoice.amount) - Number(invoice.received)).toFixed(6) : "0";
  return (
    <div className="progress">
      <div className="progress-top">
        <b>
          {money(invoice.received)}
          <small>of {money(invoice.amount)} USDC received</small>
        </b>
      </div>
      <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)} aria-label="Share of the invoice received">
        <span style={{ width: `${share}%` }} />
      </div>
      <div className="progress-key">
        <span>{invoice.dueOn ? `Due ${day(invoice.dueOn)}` : "No due date"}</span>
        <span>{compare(left, "0") > 0 ? `${money(left)} to go` : "Fully received"}</span>
      </div>
    </div>
  );
}

/** Payments into an invoice. Paid means delivered and counted, never just sent. */
export function PaymentRows({ invoice, href }: { invoice: Invoice; href: (transfer: string) => string }): ReactNode {
  const zone = useTimeZone();
  return (
    <div className="pay-rows">
      {invoice.payments.map((payment) => (
        <Link key={payment.transfer} className="pay-row" to={href(payment.transfer)}>
          <span>
            <b>{payment.delivered ? `${money(payment.delivered)} USDC delivered` : payment.sent ? `${money(payment.sent)} USDC sent` : "Reading the amount"}</b>
            <small>
              {day(payment.createdAt, zone)}, {FUNDS_LABEL[payment.funds]}
            </small>
          </span>
          <span className="pay-right">
            <TransferPill state={payment.state} direction="in" />
          </span>
        </Link>
      ))}
    </div>
  );
}

function demoBlocker(invoice: Invoice, perPayment: string, leftToday: string, available: boolean): string | null {
  if (invoice.status === "paid") return "This invoice is already paid.";
  if (invoice.status === "not_open") return "The invoice has to be open before anyone can pay it.";
  if (invoice.status === "paying") return "A payment is already on its way. Wait for it to land before sending more.";
  if (!available) return "The demo payer isn't running on this server. Pay from a Base wallet instead.";
  if (compare(invoice.amount, perPayment) > 0) return `The demo payer sends at most ${money(perPayment)} USDC. Make an invoice for less to try it.`;
  if (compare(invoice.amount, leftToday) > 0) return `The demo payer has ${money(leftToday)} USDC of test funds left today. Try a smaller invoice or come back tomorrow.`;
  return null;
}

/**
 * Lets someone without Base funds watch income arrive: a payer on the server sends test USDC from
 * Base, capped per payment, per vault each day and per day.
 */
export function DemoPayerCard({ invoice, onPaid }: { invoice: Invoice; onPaid?: (transfer: string) => void }): ReactNode {
  const status = useStatus();
  const client = useQueryClient();
  const pay = useMutation({
    mutationFn: () => api.post<{ transfer: string; state: string }>(`/invoices/${invoice.id}/demo-payment`),
    onSuccess: async ({ transfer }) => {
      await client.invalidateQueries({ queryKey: ["invoice", invoice.id] });
      onPaid?.(transfer);
    },
  });
  const payer = status.data?.demoPayer;
  const blocker = payer ? demoBlocker(invoice, payer.perPayment, payer.leftToday, payer.available) : null;
  return (
    <div className="aside-card method">
      <h2>
        <HandCoins className="i" aria-hidden="true" />
        No Base wallet? Use the demo payer
      </h2>
      <p>A payer run by Veltrin sends test USDC from Base Sepolia to this invoice, so you can watch it land and split.</p>
      {status.isPending ? (
        <Skeleton width="70%" />
      ) : payer ? (
        <p className="hint">
          Up to {money(payer.perVault)} USDC a day for each vault, {money(payer.leftToday)} USDC left today across all of them.
        </p>
      ) : (
        <p className="hint">The payer's allowance couldn't be read.</p>
      )}
      <button
        type="button"
        className="btn btn-quiet btn-block"
        onClick={() => pay.mutate()}
        disabled={!payer || blocker !== null || pay.isPending || pay.isSuccess}
        aria-describedby={blocker ? `demo-blocker-${invoice.id}` : undefined}
      >
        <Split className="i" aria-hidden="true" />
        {pay.isPending ? "Sending from Base" : pay.isSuccess ? "Sent. Watch it land" : `Ask the demo payer to send ${money(invoice.amount)} USDC`}
      </button>
      {blocker && (
        <p className="hint" id={`demo-blocker-${invoice.id}`}>
          {blocker}
        </p>
      )}
      {pay.isError && <InlineError>{pay.error.message}</InlineError>}
    </div>
  );
}

/** Why a control is off for the demo vault: anyone can watch it, only its owner can sign. */
export function WatchOnly({ children }: { children: ReactNode }): ReactNode {
  return (
    <p className="watch-note">
      <Eye className="i" aria-hidden="true" />
      <span>Watch-only demo vault. {children} Connect your own wallet to try it on your vault.</span>
    </p>
  );
}
