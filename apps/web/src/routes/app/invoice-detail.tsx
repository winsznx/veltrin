import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ExternalLink, FileDown, FileX, LoaderCircle, Lock, Receipt } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, fileUrl, type Invoice, type Prepared } from "../../lib/api.ts";
import { STEP_LABEL, useSignedAction } from "../../lib/actions.ts";
import { day, money, short } from "../../lib/format.ts";
import { useInvoice } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { CopyButton, stellarExpert } from "../../ui/copy.tsx";
import { DemoPayerCard, InvoiceProgress, PaymentRows, WatchOnly } from "../../ui/invoice-parts.tsx";
import { Qr } from "../../ui/qr.tsx";
import { SplitWarning } from "../../ui/receipt-view.tsx";
import { EmptyState, ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { InvoicePill } from "../../ui/status.tsx";
import "../../styles/invoices.css";
import { useTimeZone } from "../../lib/time-zone.tsx";

export const checkoutUrl = (id: string): string => `${window.location.origin}/checkout/${id}`;

function OpenIt({ invoice }: { invoice: Invoice }): ReactNode {
  const { canSign } = useSession();
  const signer = useSignedAction();
  const client = useQueryClient();
  const busy = ["preparing", "signing", "sending"].includes(signer.step);
  const open = async () => {
    if (await signer.run(() => api.post<Prepared>(`/invoices/${invoice.id}/open`), [{ kind: "open_invoice", vault: invoice.vault, invoice: invoice.id }]))
      await client.invalidateQueries({ queryKey: ["invoice", invoice.id] });
  };
  return (
    <div className="notice notice-warn">
      <Lock className="i" aria-hidden="true" />
      <div>
        <b>Open the invoice before you share it.</b>
        <p>Its address on Stellar doesn't exist yet, so nobody can pay it. Opening it takes one signature.</p>
        {signer.step === "done" && signer.result && !signer.result.confirmed && <p>Sent. Stellar hasn't confirmed it yet, so this can take a few more seconds.</p>}
        {signer.error && <InlineError>{signer.error}</InlineError>}
        <div className="actions">
          <button
            type="button"
            className="btn btn-signal btn-sm"
            disabled={!canSign || busy}
            onClick={() => void open()}
          >
            {busy && <LoaderCircle className="i spin" aria-hidden="true" />}
            {busy ? STEP_LABEL[signer.step] : "Open it"}
          </button>
        </div>
        {!canSign && <WatchOnly>Opening an invoice takes the owner's signature.</WatchOnly>}
      </div>
    </div>
  );
}

function Share({ invoice }: { invoice: Invoice }): ReactNode {
  const url = checkoutUrl(invoice.id);
  const note =
    invoice.status === "not_open"
      ? "The link works once the invoice is open."
      : invoice.status === "paid"
        ? "Paid in full. The link now shows the payer their receipt."
        : "Anyone with it can pay from a Base wallet. No account needed.";
  return (
    <section className="card card-pad share" aria-label="Share the invoice">
      <Qr value={url} size={148} label={`QR code for the checkout link of ${invoice.title}`} />
      <div className="share-body">
        <h2>Share the checkout link</h2>
        <p>{note}</p>
        <div className="share-link">
          <code>{url.replace(/^https?:\/\//, "")}</code>
          <CopyButton value={url} label="Copy the checkout link" />
        </div>
        <div className="share-actions">
          <a className="btn btn-quiet btn-sm" href={`/checkout/${invoice.id}`} target="_blank" rel="noreferrer">
            <ExternalLink className="i" aria-hidden="true" />
            Open checkout
          </a>
          <a className="btn btn-quiet btn-sm" href={fileUrl(`/invoices/${invoice.id}.pdf`)} download>
            <FileDown className="i" aria-hidden="true" />
            Download PDF
          </a>
        </div>
      </div>
    </section>
  );
}

function Facts({ invoice }: { invoice: Invoice }): ReactNode {
  const zone = useTimeZone();
  return (
    <section className="aside-card">
      <dl className="kv">
        <div>
          <dt>Amount</dt>
          <dd>{money(invoice.amount)} USDC</dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>{money(invoice.received)} USDC</dd>
        </div>
        <div>
          <dt>Due</dt>
          <dd>{invoice.dueOn ? day(invoice.dueOn) : "No due date"}</dd>
        </div>
        <div>
          <dt>Made</dt>
          <dd>{day(invoice.createdAt, zone)}</dd>
        </div>
        <div>
          <dt>Paid from</dt>
          <dd>{invoice.network}</dd>
        </div>
        <div>
          <dt>Pays into</dt>
          <dd>
            <span className="addr">
              <code>{short(invoice.collection)}</code>
              <CopyButton value={invoice.collection} label="Copy the invoice's Stellar address" />
              <a className="icon-btn" href={stellarExpert("contract", invoice.collection)} target="_blank" rel="noreferrer" aria-label="Open the address on Stellar Expert">
                <ExternalLink className="i" aria-hidden="true" />
              </a>
            </span>
          </dd>
        </div>
      </dl>
    </section>
  );
}

function DetailSkeleton(): ReactNode {
  return (
    <Loading label="Reading the invoice">
      <section className="page-head">
        <div>
          <Skeleton width={80} height={16} />
          <Skeleton width="70%" height={44} style={{ marginTop: 14 }} />
          <Skeleton width="40%" height={18} style={{ marginTop: 14 }} />
        </div>
      </section>
      <div className="two-col">
        <div className="stack">
          <Skeleton width="100%" height={110} radius={16} />
          <Skeleton width="100%" height={190} radius={16} />
        </div>
        <Skeleton width="100%" height={300} radius={18} />
      </div>
    </Loading>
  );
}

export function InvoiceDetail(): ReactNode {
  const { id } = useParams();
  const invoice = useInvoice(id);

  if (invoice.isPending) return <DetailSkeleton />;
  if (invoice.isError) {
    if (invoice.error instanceof ApiError && invoice.error.status === 404)
      return (
        <EmptyState
          icon={FileX}
          title="There's no invoice here"
          actions={
            <Link className="btn btn-quiet" to="/app/receive">
              Back to Get paid
            </Link>
          }
        >
          The link may be mistyped, or the invoice belongs to another server.
        </EmptyState>
      );
    return <ErrorState title="The invoice didn't load" error={invoice.error} retry={() => void invoice.refetch()} />;
  }

  const data = invoice.data;
  return (
    <div>
      <section className="page-head">
        <div>
          <Link className="back-link" to="/app/receive">
            <ChevronLeft className="i" aria-hidden="true" />
            Get paid
          </Link>
          <h1>
            {data.title}. {money(data.amount)} USDC.
          </h1>
          <div className="inv-head-meta">
            <InvoicePill status={data.status} />
            <span>{data.dueOn ? `Due ${day(data.dueOn)}` : "No due date"}</span>
          </div>
        </div>
      </section>
      <div className="two-col">
        <div className="stack">
          {data.status === "not_open" && <OpenIt invoice={data} />}
          <SplitWarning warning={data.splitWarning} />
          <section className="card card-pad">
            <InvoiceProgress invoice={data} />
          </section>
          <Share invoice={data} />
          <section>
            <div className="section-head">
              <h2>Payments</h2>
            </div>
            <div className="card card-pad">
              {data.payments.length > 0 ? (
                <PaymentRows invoice={data} href={(transfer) => `/app/activity/${transfer}`} />
              ) : (
                <EmptyState icon={Receipt} title="No payments yet">
                  When a payer sends from Base, Arbitrum, Ethereum or Polygon, it shows up here within seconds and lands in your vault in about half a minute.
                </EmptyState>
              )}
            </div>
          </section>
        </div>
        <div className="aside-stack">
          <Facts invoice={data} />
          {data.status === "paid" ? null : <DemoPayerCard invoice={data} />}
        </div>
      </div>
    </div>
  );
}
