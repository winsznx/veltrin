import { Receipt as ReceiptIcon, Send } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { directionOf, type ActivityItem } from "../../lib/api.ts";
import { useActivity } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { ActivityRow, REFUSED_FILTER } from "../../ui/activity-row.tsx";
import { EmptyState, ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import "../../styles/activity.css";
import { useTimeZone, zoneName } from "../../lib/time-zone.tsx";

type Filter = "all" | "out" | "in" | typeof REFUSED_FILTER;
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "out", label: "Paid" },
  { id: "in", label: "Got paid" },
  { id: REFUSED_FILTER, label: "Refused" },
];

const EMPTY: Record<Exclude<Filter, "all">, { title: string; body: string }> = {
  out: { title: "Nothing paid out yet", body: "Payments you send show up here, with the chain they landed on." },
  in: { title: "No income yet", body: "Income that lands on one of your invoices shows up here." },
  [REFUSED_FILTER]: { title: "No refused calls", body: "A call the vault turns down, such as a stranger trying to withdraw, shows up here." },
};

const matches = (item: ActivityItem, filter: Filter): boolean =>
  filter === "all" || (filter === REFUSED_FILTER ? item.kind === "refusal" : directionOf(item) === filter);

function Rows(): ReactNode {
  return (
    <Loading label="Reading your activity">
      <div className="activity act-list">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="act-sk">
            <Skeleton width={34} height={34} radius={17} />
            <span className="act-sk-mid">
              <Skeleton width="46%" height={15} />
              <Skeleton width="32%" height={12} />
            </span>
            <span className="act-sk-end">
              <Skeleton width={60} height={15} />
              <Skeleton width={86} height={22} radius={11} />
            </span>
          </div>
        ))}
      </div>
    </Loading>
  );
}

export function Activity(): ReactNode {
  const zone = useTimeZone();
  const { vault } = useSession();
  const activity = useActivity(vault);
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.find(({ id }) => id === params.get("show"))?.id ?? "all";
  const setFilter = (id: Filter) => setParams(id === "all" ? {} : { show: id }, { replace: true });
  const items = (activity.data ?? []).filter((item) => matches(item, filter));
  const total = activity.data?.length ?? 0;
  const refused = activity.data?.filter(({ kind }) => kind === "refusal").length ?? 0;
  const payments = total - refused;

  return (
    <div className="activity-page">
      <section className="page-head">
        <div>
          <h1>Every payment and every refused call, with its hashes.</h1>
          <p>Each payment opens a receipt you can check on both chains, wherever it was made. A refused call opens its transaction on Stellar.</p>
        </div>
      </section>
      <div className="act-toolbar">
        <div className="segmented" role="radiogroup" aria-label="Show">
          {FILTERS.map(({ id, label }) => (
            <button key={id} type="button" role="radio" aria-checked={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        {activity.data && (
          <p>
            {payments === 1 ? "1 payment" : `${payments} payments`}
            {refused > 0 && (refused === 1 ? ", 1 refused call" : `, ${refused} refused calls`)}, newest first, times in {zoneName(zone)}
          </p>
        )}
      </div>
      {activity.isError ? (
        <div className="card">
          <ErrorState title="Activity didn't load" error={activity.error} retry={() => void activity.refetch()} />
        </div>
      ) : !activity.data ? (
        <Rows />
      ) : items.length === 0 ? (
        <div className="card">
          {total === 0 ? (
            <EmptyState
              icon={ReceiptIcon}
              title="No payments yet"
              actions={
                <Link className="btn btn-signal" to="/app/pay/new">
                  <Send className="i" aria-hidden="true" />
                  Pay someone
                </Link>
              }
            >
              Every payment you send and every payment you get shows up here.
            </EmptyState>
          ) : (
            filter !== "all" && (
              <EmptyState icon={ReceiptIcon} title={EMPTY[filter].title}>
                {EMPTY[filter].body}
              </EmptyState>
            )
          )}
        </div>
      ) : (
        <div className="activity act-list">
          {items.map((item) => (
            <ActivityRow key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}
