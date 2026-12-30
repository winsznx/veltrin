import { ChevronLeft, CircleX, Clock, RefreshCw, SearchX, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ApiError, isTransfer, type Receipt } from "../lib/api.ts";
import { ago } from "../lib/format.ts";
import { isSettled, useActivity, useReceipt } from "../lib/queries.ts";
import { useSession } from "../lib/session.tsx";
import { ReceiptView, SplitWarning, Stages } from "./receipt-view.tsx";
import { receiptHeadline } from "../lib/receipt-words.ts";
import { EmptyState, ErrorState, Loading, Skeleton } from "./states.tsx";
import { FUNDS_LABEL } from "./status.tsx";
import { useTimeZone, zoneName } from "../lib/time-zone.tsx";

function Problem({ receipt }: { receipt: Receipt }): ReactNode {
  if (receipt.state === "SOURCE_REJECTED")
    return (
      <div className="notice notice-plain">
        <CircleX className="i" aria-hidden="true" />
        <div>
          <b>Nothing left the vault.</b>
          <p>The network refused the transaction, so no USDC was burned and no debt was taken on. You can pay again with a new quote.</p>
          <div className="actions">
            <Link className="btn btn-quiet btn-sm" to="/app/pay/new">
              Pay again
            </Link>
          </div>
        </div>
      </div>
    );
  if (receipt.splitWarning) return <SplitWarning warning={receipt.splitWarning} />;
  if (receipt.state === "ACTION_REQUIRED")
    return (
      <div className="notice notice-warn">
        <TriangleAlert className="i" aria-hidden="true" />
        <div>
          <b>This transfer stopped and needs a look.</b>
          <p>{receipt.problem ?? "The worker couldn't finish it on its own."}</p>
          {receipt.funds !== "delivered" && (
            <p>The burn below is final, so the USDC is not lost. Delivery can be finished from Circle's attestation by anyone, and nothing is ever sent twice.</p>
          )}
        </div>
      </div>
    );
  if (receipt.problem && !isSettled(receipt))
    return (
      <div className="notice notice-info">
        <RefreshCw className="i" aria-hidden="true" />
        <div>
          <b>Retrying a step.</b>
          <p>{receipt.problem}</p>
        </div>
      </div>
    );
  return null;
}

function DetailSkeleton(): ReactNode {
  return (
    <Loading label="Reading this transfer">
      <section className="page-head">
        <div>
          <Skeleton width="70%" height={44} />
          <Skeleton width="40%" height={18} style={{ marginTop: 14 }} />
        </div>
      </section>
      <div className="two-col">
        <Skeleton width="100%" height={460} radius={18} />
        <Skeleton width="100%" height={260} radius={18} />
      </div>
    </Loading>
  );
}

/** One transfer, either as a live tracker or as a settled receipt. */
export function TransferDetail({ id, mode }: { id: string | undefined; mode: "track" | "receipt" }): ReactNode {
  const zone = useTimeZone();
  const { vault } = useSession();
  const receipt = useReceipt(id);
  const activity = useActivity(vault);
  const back = mode === "track" ? { to: "/app/pay/new", label: "Pay" } : { to: "/app/activity", label: "Activity" };

  if (receipt.isError) {
    if (receipt.error instanceof ApiError && receipt.error.status === 404)
      return (
        <EmptyState
          icon={SearchX}
          title="No transfer with this ID"
          actions={
            <Link className="btn btn-quiet" to="/app/activity">
              See all activity
            </Link>
          }
        >
          It may belong to another vault, or the link was cut short.
        </EmptyState>
      );
    return <ErrorState title="This transfer didn't load" error={receipt.error} retry={() => void receipt.refetch()} />;
  }
  if (!receipt.data) return <DetailSkeleton />;

  const data = receipt.data;
  const invoice = activity.data?.filter(isTransfer).find((item) => item.id === data.id)?.invoice;
  const settled = isSettled(data);
  const meta = (
    <div className="track-meta" aria-live="polite">
      <span>
        <Clock className="i" aria-hidden="true" />
        Checked {ago(new Date(receipt.dataUpdatedAt).toISOString())}
      </span>
      {!settled && <span>Checking every few seconds</span>}
      <span>Times in {zoneName(zone)}</span>
    </div>
  );

  return (
    <div className="transfer">
      <Link className="back-link" to={back.to}>
        <ChevronLeft className="i" aria-hidden="true" />
        {back.label}
      </Link>
      <section className="page-head">
        <div>
          <h1>{receiptHeadline(data)}</h1>
          <p>{settled ? FUNDS_LABEL[data.funds] : "This page updates on its own. You can close it, the transfer carries on."}</p>
        </div>
      </section>
      {mode === "track" ? (
        <div className="stack transfer-track">
          <Problem receipt={data} />
          <div className="track-card">
            <Stages receipt={data} />
            {meta}
          </div>
          <ReceiptView receipt={data} invoiceTitle={invoice?.title} />
        </div>
      ) : (
        <div className="two-col">
          <div className="stack">
            <Problem receipt={data} />
            <ReceiptView receipt={data} invoiceTitle={invoice?.title} />
          </div>
          <aside className="track-card">
            <Stages receipt={data} />
            {meta}
          </aside>
        </div>
      )}
    </div>
  );
}
