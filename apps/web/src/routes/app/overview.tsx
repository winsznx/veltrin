import { ArrowDownLeft, ArrowLeftRight, ChevronRight, CirclePlus, Gauge, Landmark, Receipt, Send, TriangleAlert, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { isTransfer, type ActivityItem, type Position, type TransferActivity } from "../../lib/api.ts";
import { amount, clock, isPositive, money, owed, yearly } from "../../lib/format.ts";
import { useActivity, usePosition } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { ActivityRow, REFUSED_FILTER } from "../../ui/activity-row.tsx";
import { Logo, Usdc } from "../../ui/brand.tsx";
import { RouteLoop } from "../../ui/route-loop.tsx";
import { EmptyState, ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { useTimeZone, zoneName } from "../../lib/time-zone.tsx";

function headline(position: Position): string {
  const held = position.collateral.filter(({ amount: units }) => isPositive(units));
  if (held.length === 0) {
    return isPositive(position.cash)
      ? `You have ${money(position.cash)} USDC to pay with. Add XLM to pay from credit too.`
      : "Your vault is ready. Add XLM to start paying from credit.";
  }
  const keep = held.map(({ amount: units, symbol }) => `${amount(units)} ${symbol}`).join(" and ");
  return `You can pay up to ${money(position.payUpTo)} USDC today and keep all ${keep}.`;
}

function Lede({ position }: { position: Position }): ReactNode {
  const zone = useTimeZone();
  const read = `Read at ${clock(new Date(position.prices.checkedAt * 1000).toISOString(), zone)}.`;
  const held = position.collateral.find(({ amount: units }) => isPositive(units));
  if (!held) return <p>{read}</p>;
  return (
    <p className="lede">
      <Logo name="xlm" size={18} decorative />
      <span>
        {amount(held.amount)} {held.symbol} held as collateral, worth {money(held.value)} USD at {money(held.price, 4)}. <span className="hide-s">{read}</span>
      </span>
    </p>
  );
}

function Stats({ position }: { position: Position }): ReactNode {
  const moving = position.inTransit.count > 0;
  const transit = (Number(position.inTransit.out) + Number(position.inTransit.in)).toFixed(6);
  return (
    <dl className="stats">
      <div className="stat">
        <dt>
          <Wallet className="i" aria-hidden="true" />
          Available cash
        </dt>
        <dd>
          {money(position.cash)}
          <Usdc />
        </dd>
        <p>{isPositive(position.reserve) ? `Plus ${money(position.reserve)} in reserve` : "No reserve set aside yet"}</p>
      </div>
      <div className="stat key">
        <dt>
          <Gauge className="i" aria-hidden="true" />
          Available credit
        </dt>
        <dd>
          {money(position.credit)}
          <Usdc />
        </dd>
        <p>{position.health ? `Health ${money(position.health)}, floor ${money(position.minHealth)}` : "Add collateral to open credit"}</p>
      </div>
      <div className="stat">
        <dt>
          <Landmark className="i" aria-hidden="true" />
          Total debt
        </dt>
        <dd>
          {owed(position.debt)}
          <Usdc />
        </dd>
        <p>
          {isPositive(position.debt) ? (
            <span>
              {yearly(position.borrowRateYearly)} a year
              {(position.rule?.repayBps ?? 0) > 0 && <span className="hide-s">, repaid from income</span>}
            </span>
          ) : (
            "Nothing borrowed"
          )}
        </p>
      </div>
      <div className="stat">
        <dt>
          <ArrowLeftRight className="i" aria-hidden="true" />
          In transit
        </dt>
        <dd>
          {money(transit)}
          <Usdc />
        </dd>
        <p>{moving ? <Pill tone="moving">{position.inTransit.count === 1 ? "1 payment moving" : `${position.inTransit.count} payments moving`}</Pill> : "Nothing moving now"}</p>
      </div>
    </dl>
  );
}

function NextAction({ position, attention }: { position: Position; attention: TransferActivity | undefined }): ReactNode {
  const empty = !isPositive(position.cash) && !position.collateral.some(({ amount: units }) => isPositive(units));
  if (empty)
    return (
      <div className="actions">
        <Link className="btn btn-signal" to="/app/fund">
          <CirclePlus className="i" aria-hidden="true" />
          Add funds
        </Link>
      </div>
    );
  return (
    <div className="actions">
      {attention && (
        <Link className="btn btn-quiet" to={`/app/activity/${attention.id}`}>
          <TriangleAlert className="i" aria-hidden="true" />
          Check a payment
        </Link>
      )}
      <Link className="btn btn-signal" to="/app/pay/new">
        <Send className="i" aria-hidden="true" />
        Pay someone
      </Link>
      <Link className="btn btn-quiet" to="/app/receive">
        <ArrowDownLeft className="i" aria-hidden="true" />
        Get paid
      </Link>
    </div>
  );
}

/** The first screen after connecting: money, the next action and the loop, all above the fold. */
export function OverviewBoard({
  position,
  activity,
  activityFailed,
}: {
  position: Position;
  activity: ActivityItem[];
  activityFailed?: { error: unknown; retry: () => void };
}): ReactNode {
  const zone = useTimeZone();
  const attention = activity.filter(isTransfer).find(({ state }) => state === "ACTION_REQUIRED");
  const payments = activity.filter(({ kind }) => kind !== "refusal");
  const refused = activity.length - payments.length;
  return (
    <div className="overview">
      <section className="page-head">
        <div>
          <h1>{headline(position)}</h1>
          <Lede position={position} />
        </div>
        <NextAction position={position} attention={attention} />
      </section>
      <Stats position={position} />
      {position.paused && (
        <div className="notice notice-warn ov-notice">
          <TriangleAlert className="i" aria-hidden="true" />
          <div>
            <b>Your rule is paused.</b>
            <p>
              Income waits in the vault until you resume it. <Link className="link" to="/app/rules">Open your rule</Link>
            </p>
          </div>
        </div>
      )}
      <div className="lower">
        <section>
          <div className="section-head">
            <h2>How your money moves</h2>
            <Link className="link" to="/app/rules">
              Edit your rule
              <ChevronRight className="i" aria-hidden="true" />
            </Link>
          </div>
          <RouteLoop activity={activity} rule={position.rule} inTransit={position.inTransit} />
        </section>
        <section>
          <div className="section-head">
            <h2>Activity</h2>
            {payments.length > 0 && (
              <Link className="link" to="/app/activity">
                See all
                <ChevronRight className="i" aria-hidden="true" />
              </Link>
            )}
          </div>
          {activityFailed ? (
            <div className="activity activity-empty">
              <ErrorState title="Your activity didn't load" error={activityFailed.error} retry={activityFailed.retry} />
            </div>
          ) : payments.length > 0 ? (
            <div className="activity">
              {payments.slice(0, 4).map((item) => (
                <ActivityRow key={item.id} item={item} />
              ))}
            </div>
          ) : (
            <div className="activity activity-empty">
              <EmptyState icon={Receipt} title="No payments yet">
                Every payment you send and every payment you get lands here, each with both chains' hashes.
              </EmptyState>
            </div>
          )}
          {refused > 0 && (
            <p className="hint">
              <Link className="link" to={`/app/activity?show=${REFUSED_FILTER}`}>
                {refused === 1 ? "1 refused call" : `${refused} refused calls`}, see why
                <ChevronRight className="i" aria-hidden="true" />
              </Link>
            </p>
          )}
          <p className="hint">Times in {zoneName(zone)}.</p>
        </section>
      </div>
    </div>
  );
}

export function OverviewSkeleton(): ReactNode {
  return (
    <Loading label="Reading your vault">
      <div className="overview">
        <section className="page-head">
          <div>
            <Skeleton width="86%" height={46} />
            <Skeleton width="58%" height={46} style={{ marginTop: 8 }} />
            <Skeleton width="44%" height={18} style={{ marginTop: 16 }} />
          </div>
          <div className="actions">
            <Skeleton width={150} height={44} radius={10} />
            <Skeleton width={120} height={44} radius={10} />
          </div>
        </section>
        <dl className="stats">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="stat">
              <Skeleton width={110} height={18} />
              <Skeleton width={150} height={40} />
              <Skeleton width={140} height={16} />
            </div>
          ))}
        </dl>
        <div className="lower">
          <section>
            <Skeleton width={190} height={22} style={{ marginBottom: 14 }} />
            <Skeleton width="100%" height={0} style={{ aspectRatio: "600 / 340", height: "auto" }} radius={18} />
          </section>
          <section>
            <Skeleton width={90} height={22} style={{ marginBottom: 14 }} />
            <Skeleton width="100%" height={300} radius={18} />
          </section>
        </div>
      </div>
    </Loading>
  );
}

export function Overview(): ReactNode {
  const { vault } = useSession();
  const position = usePosition(vault);
  const activity = useActivity(vault);
  if (position.isError) return <ErrorState title="Your vault didn't load" error={position.error} retry={() => void position.refetch()} />;
  if (!position.data || activity.isPending) return <OverviewSkeleton />;
  return (
    <OverviewBoard
      position={position.data}
      activity={activity.data ?? []}
      activityFailed={activity.isError ? { error: activity.error, retry: () => void activity.refetch() } : undefined}
    />
  );
}
