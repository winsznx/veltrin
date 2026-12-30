import { SearchX, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import { ApiError } from "../../lib/api.ts";
import { useReceipt } from "../../lib/queries.ts";
import { ReceiptView, SplitWarning, Stages } from "../../ui/receipt-view.tsx";
import { receiptHeadline } from "../../lib/receipt-words.ts";
import { EmptyState, ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import "../../styles/activity.css";

/** A receipt anyone with the link can check. It adds only the invoice's title or the schedule's note to what the chains already show. */
export function PublicReceipt(): ReactNode {
  const { id } = useParams();
  const receipt = useReceipt(id);

  if (receipt.isError) {
    return receipt.error instanceof ApiError && receipt.error.status === 404 ? (
      <EmptyState
        icon={SearchX}
        title="No receipt with this ID"
        actions={
          <Link className="btn btn-quiet" to="/">
            Go to Veltrin
          </Link>
        }
      >
        Check the link was copied whole. Receipt IDs are long on purpose, so nobody can guess one.
      </EmptyState>
    ) : (
      <ErrorState title="This receipt didn't load" error={receipt.error} retry={() => void receipt.refetch()} />
    );
  }

  return (
    <div className="public-rcpt">
      <header className="public-head">
        <span className="label">Receipt</span>
        {receipt.data ? <h1>{receiptHeadline(receipt.data)}</h1> : <Skeleton width="80%" height={40} style={{ marginTop: 10 }} />}
        <p>
          <ShieldCheck className="i" aria-hidden="true" style={{ display: "inline", verticalAlign: "-3px", marginRight: 6 }} />
          Every amount below comes from the chains. Open each hash to check it on the chain's own explorer. Times are in UTC.
        </p>
      </header>
      {receipt.data ? (
        <>
          <div className="track-card">
            <Stages receipt={receipt.data} />
          </div>
          <SplitWarning warning={receipt.data.splitWarning} />
          <ReceiptView receipt={receipt.data} />
        </>
      ) : (
        <Loading label="Reading this receipt">
          <Skeleton width="100%" height={180} radius={18} />
          <Skeleton width="100%" height={420} radius={18} style={{ marginTop: 18 }} />
        </Loading>
      )}
    </div>
  );
}
