import { FileDown, FilePlus, FileText } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { fileUrl, type Invoice } from "../../lib/api.ts";
import { compare, day, money } from "../../lib/format.ts";
import { useInvoices, usePosition } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { EmptyState, ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import { InvoicePill } from "../../ui/status.tsx";
import { SplitCard, WatchOnly } from "../../ui/invoice-parts.tsx";
import "../../styles/invoices.css";
import { useTimeZone } from "../../lib/time-zone.tsx";

function InvoiceRow({ invoice }: { invoice: Invoice }): ReactNode {
  const zone = useTimeZone();
  const partly = compare(invoice.received, "0") > 0 && invoice.status !== "paid";
  return (
    <Link className="inv-row" to={`/app/invoices/${invoice.id}`}>
      <span className="inv-icon">
        <FileText className="i" aria-hidden="true" />
      </span>
      <span className="inv-what">
        <b>{invoice.title}</b>
        <small>{invoice.dueOn ? `Due ${day(invoice.dueOn)}` : `Made ${day(invoice.createdAt, zone)}`}</small>
      </span>
      <span className="inv-amt">
        <b>
          {money(invoice.amount)}
          <small>{partly ? `${money(invoice.received)} in` : "USDC"}</small>
        </b>
        <InvoicePill status={invoice.status} />
      </span>
    </Link>
  );
}

function ListSkeleton(): ReactNode {
  return (
    <Loading label="Reading your invoices">
      <div className="card inv-list">
        {[0, 1, 2].map((row) => (
          <div key={row} className="inv-row">
            <Skeleton width={40} height={40} radius={11} />
            <span className="inv-what">
              <Skeleton width="50%" height={16} />
              <Skeleton width="30%" height={13} />
            </span>
            <span className="inv-amt">
              <Skeleton width={70} height={16} />
              <Skeleton width={90} height={22} radius={999} />
            </span>
          </div>
        ))}
      </div>
    </Loading>
  );
}

export function Receive(): ReactNode {
  const { vault, canSign } = useSession();
  const invoices = useInvoices(vault);
  const position = usePosition(vault);
  const open = invoices.data?.filter(({ status }) => status !== "paid") ?? [];
  const paid = invoices.data?.filter(({ status }) => status === "paid") ?? [];

  return (
    <div>
      <section className="page-head">
        <div>
          <h1>Get paid in USDC from Base, Arbitrum, Ethereum or Polygon. Your rule repays the debt as it lands.</h1>
          <p>Each invoice has its own address on Stellar. A payer sends USDC from Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia or Polygon PoS Amoy and Veltrin mints it on Stellar once Circle signs the transfer.</p>
        </div>
        <div className="actions">
          {vault && invoices.data && invoices.data.length > 0 && (
            <a className="btn btn-quiet" href={fileUrl(`/vaults/${vault}/invoices.csv`)} download>
              <FileDown className="i" aria-hidden="true" />
              Export CSV
            </a>
          )}
          {canSign ? (
            <Link className="btn btn-signal" to="/app/invoices/new">
              <FilePlus className="i" aria-hidden="true" />
              New invoice
            </Link>
          ) : (
            <button type="button" className="btn btn-signal" disabled aria-describedby="receive-watch">
              <FilePlus className="i" aria-hidden="true" />
              New invoice
            </button>
          )}
        </div>
      </section>
      {!canSign && (
        <div id="receive-watch" className="receive-watch">
          <WatchOnly>Opening an invoice's address takes the owner's signature.</WatchOnly>
        </div>
      )}
      <div className="two-col">
        <div className="stack">
          {invoices.isPending && <ListSkeleton />}
          {invoices.isError && <ErrorState title="Your invoices didn't load" error={invoices.error} retry={() => void invoices.refetch()} />}
          {invoices.data && invoices.data.length === 0 && (
            <div className="card">
              <EmptyState
                icon={FileText}
                title="No invoices yet"
                actions={
                  canSign && (
                    <Link className="btn btn-signal" to="/app/invoices/new">
                      <FilePlus className="i" aria-hidden="true" />
                      Make your first invoice
                    </Link>
                  )
                }
              >
                Make an invoice and share its link. Your client pays from Base, Arbitrum, Ethereum or Polygon, and your rule splits it the moment it lands: repay, reserve, then the rest to you.
              </EmptyState>
            </div>
          )}
          {open.length > 0 && (
            <section>
              <div className="section-head">
                <h2>Waiting for payment</h2>
              </div>
              <div className="card inv-list">
                {open.map((invoice) => (
                  <InvoiceRow key={invoice.id} invoice={invoice} />
                ))}
              </div>
            </section>
          )}
          {paid.length > 0 && (
            <section>
              <div className="section-head">
                <h2>Paid</h2>
              </div>
              <div className="card inv-list">
                {paid.map((invoice) => (
                  <InvoiceRow key={invoice.id} invoice={invoice} />
                ))}
              </div>
            </section>
          )}
        </div>
        <div className="aside-stack">
          {position.data ? (
            <SplitCard rule={position.data.rule} paused={position.data.paused} />
          ) : position.isError ? (
            <ErrorState title="Your rule didn't load" error={position.error} retry={() => void position.refetch()} />
          ) : (
            <div className="aside-card split-card" aria-busy="true">
              <Skeleton width="70%" height={20} />
              <Skeleton width="100%" height={8} />
              <Skeleton width="90%" />
              <Skeleton width="80%" />
              <Skeleton width="85%" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
