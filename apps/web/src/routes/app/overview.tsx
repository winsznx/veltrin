import { ArrowDownLeft, ArrowLeftRight, ChevronRight, CirclePlus, ExternalLink, FilePlus, Gauge, Landmark, Receipt, Send, Split, TriangleAlert, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { isTransfer, type ActivityItem, type Invoice, type Position, type RepayRule, type Rule, type Schedule, type TransferActivity } from "../../lib/api.ts";
import { amount, clock, fromUnits, isPositive, money, owed, toUnits, yearly } from "../../lib/format.ts";
import { fallToFloor, healthText } from "../../lib/health.ts";
import { useActivity, useInvoices, usePosition, useRepayRule, useSchedules } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { repaysDebt, splitOf } from "../../lib/split.ts";
import { useTimeZone, zoneName } from "../../lib/time-zone.tsx";
import { creditLine } from "../../shell/credit-line.ts";
import { ActivityRow, REFUSED_FILTER } from "../../ui/activity-row.tsx";
import { CreditPauseNotice } from "../../ui/credit-pause-notice.tsx";
import { LiquidationNotice } from "../../ui/liquidation-notice.tsx";
import { Logo, Usdc } from "../../ui/brand.tsx";
import { CopyButton, stellarExpert } from "../../ui/copy.tsx";
import { RouteLoop } from "../../ui/route-loop.tsx";
import { ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { VaultAddressNote } from "../../ui/vault-address-note.tsx";
import { upNext } from "./up-next.ts";

const BASIS_POINTS = 10_000;
const PLACES = 7;

function headline(position: Position): string {
  const held = position.collateral.filter(({ amount: units }) => isPositive(units));
  if (held.length === 0) {
    return isPositive(position.cash)
      ? `You have ${money(position.cash)} USDC to pay with. Add XLM to pay from credit too.`
      : "Your vault is ready. Add XLM to start paying from credit.";
  }
  const keep = held.map(({ amount: units, symbol }) => `${amount(units)} ${symbol}`).join(" and ");
  return `You can pay up to ${money(position.payUpTo)} USDC today, Circle's fee included, and keep all ${keep}.`;
}

function lede(position: Position): string {
  const spend = "Payments go from cash first, then from credit against what you hold.";
  if (!position.rule) return `${spend} Set a rule to split the income that comes back.`;
  return `${spend} Income that comes back splits by your rule.`;
}

function Collateral({ position }: { position: Position }): ReactNode {
  const held = position.collateral.find(({ amount: units }) => isPositive(units));
  if (!held) return <p className="home-held">Nothing pledged yet. XLM you add opens credit.</p>;
  return (
    <p className="home-held">
      <Logo name="xlm" size={18} decorative />
      <span>
        {amount(held.amount)} {held.symbol} held as collateral{held.value !== null && held.price !== null ? `, worth ${money(held.value)} USD at ${money(held.price, 4)}` : ". The pool has no XLM price right now"}.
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
          {position.creditBlockers.length > 0 ? (
            "Paused"
          ) : (
            <>
              {money(position.credit)}
              <Usdc />
            </>
          )}
        </dd>
        <p>
          {position.creditBlockers.length > 0
            ? "The notice above says why"
            : position.health
              ? `Health ${money(position.health)}, floor ${money(position.minHealth)}`
              : "Add collateral to open credit"}
        </p>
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
              {repaysDebt(position.rule) && <span className="hide-s">, repaid from income</span>}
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

function MoneyCard({ position, schedules, invoices }: { position: Position; schedules: Schedule[]; invoices: Invoice[] }): ReactNode {
  const zone = useTimeZone();
  const read = clock(new Date(position.prices.checkedAt * 1000).toISOString(), zone);
  const lines = upNext(position, schedules, invoices);
  return (
    <section className="home-card home-money" aria-labelledby="home-money">
      <div className="home-card-head">
        <h2 id="home-money">Your money</h2>
        <span className="home-card-meta">Read at {read}</span>
      </div>
      <Collateral position={position} />
      <PayBar position={position} />
      <Stats position={position} />
      <div className="home-next">
        <h3>Up next</h3>
        <ul>
          {lines.map(({ key, text }) => (
            <li key={key} data-key={key}>
              {text}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What can be paid today, as the share that is cash and the share that would be borrowed. */
function PayBar({ position }: { position: Position }): ReactNode {
  const cash = toUnits(position.cash, PLACES);
  const credit = position.creditBlockers.length > 0 ? 0n : toUnits(position.credit, PLACES);
  if (cash + credit <= 0n) return null;
  return (
    <div className="home-pay">
      <div className="home-pay-line">
        <span>
          Where today's <b>{money(position.payUpTo)} USDC</b> comes from
        </span>
        <span className="home-card-meta">cash first, then credit</span>
      </div>
      <div className="split-bar home-pay-bar" style={{ gridTemplateColumns: `${Math.max(Number(cash), 1)}fr ${Math.max(Number(credit), 1)}fr` }} aria-hidden="true">
        <span className="pay-cash" style={cash === 0n ? { opacity: 0 } : undefined} />
        <span className="pay-credit" style={credit === 0n ? { opacity: 0 } : undefined} />
      </div>
    </div>
  );
}

function VaultCard({ vault }: { vault: string }): ReactNode {
  return (
    <section className="home-card home-vault" aria-labelledby="home-vault">
      <div className="home-card-head">
        <h2 id="home-vault">Your vault's contract</h2>
      </div>
      <p className="home-card-lede">Invoices you send pay into this vault, and each payment splits by your rule when it lands.</p>
      <div className="home-address">
        <code>{vault}</code>
        <CopyButton value={vault} label="Copy vault address" />
      </div>
      <VaultAddressNote />
      <div className="home-card-foot">
        <Link className="btn btn-quiet btn-sm" to="/app/invoices/new">
          <FilePlus className="i" aria-hidden="true" />
          New invoice
        </Link>
        <a className="link" href={stellarExpert("contract", vault)} target="_blank" rel="noreferrer">
          stellar.expert
          <ExternalLink className="i" aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}

function LoopCard({ position, activity }: { position: Position; activity: ActivityItem[] }): ReactNode {
  return (
    <section className="home-card home-loop" aria-labelledby="home-loop">
      <div className="home-card-head">
        <h2 id="home-loop">How your money moves</h2>
        <Link className="link" to="/app/rules">
          Edit your rule
          <ChevronRight className="i" aria-hidden="true" />
        </Link>
      </div>
      <RouteLoop activity={activity} rule={position.rule} inTransit={position.inTransit} />
    </section>
  );
}

function RuleCard({ position, automatic }: { position: Position; automatic: RepayRule | null }): ReactNode {
  const { rule, paused } = position;
  const live = automatic?.status === "live" ? automatic : null;
  return (
    <section className="home-card home-rule" aria-labelledby="home-rule">
      <div className="home-card-head">
        <h2 id="home-rule">Your rule</h2>
        {rule && <Pill tone={paused ? "warn" : "done"}>{paused ? "Paused" : "Splitting income"}</Pill>}
      </div>
      {rule ? (
        <>
          <p className="home-card-lede">Each payment that lands in the vault splits three ways.</p>
          <RuleShares repayBps={rule.repayBps} reserveBps={rule.reserveBps} />
          <Sample rule={rule} debt={position.debt} />
          <p className="hint">
            {rule.repayBps > 0 && !repaysDebt(rule) ? "The repay cap is 0, so nothing is repaid and that share comes to you." : `Repays at most ${money(rule.maxRepay)} USDC from each payment. Once the debt is paid, that share comes to you too.`}
          </p>
        </>
      ) : (
        <>
          <div className="home-rule-empty">
            <span className="home-rule-icon">
              <Split className="i" aria-hidden="true" />
            </span>
            <b>No rule yet</b>
            <p>Until there's a rule, income waits at its invoice address and nothing is split.</p>
          </div>
          <dl className="home-shares home-shares-about">
            {SHARES.map(({ label, about }, index) => (
              <div key={label}>
                <dt>
                  <i className={`tone-${index + 1}`} aria-hidden="true" />
                  {label}
                </dt>
                <dd>{about}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {live && (
        <p className="home-automatic">
          Automatic repayment is on: up to {money(live.cap)} USDC from cash each day, signed by Veltrin's scheduler under your account's own rule.
        </p>
      )}
      <div className="home-card-foot">
        <Link className={rule ? "link" : "btn btn-signal btn-sm"} to="/app/rules">
          {rule ? "Edit your rule" : "Set your rule"}
          {rule && <ChevronRight className="i" aria-hidden="true" />}
        </Link>
      </div>
    </section>
  );
}

const SAMPLE = "10";

/** What one payment would do if it landed now, by the contract's own arithmetic and today's debt. */
function Sample({ rule, debt }: { rule: Rule; debt: string }): ReactNode {
  const { repaid, reserved, released } = splitOf(toUnits(SAMPLE, PLACES), rule, toUnits(debt, PLACES));
  const usdc = (units: bigint): string => money(fromUnits(units.toString(), PLACES));
  return (
    <div className="home-sample">
      <b>If {money(SAMPLE)} USDC landed now</b>
      <p>
        {usdc(repaid)} would repay debt, {usdc(reserved)} would go to reserve and {usdc(released)} would come to you.
      </p>
    </div>
  );
}

const SHARES = [
  { label: "Repays debt", about: "Pays down what you borrowed, up to a cap you set." },
  { label: "Goes to reserve", about: "Stays in the vault for the next payment." },
  { label: "Comes to you", about: "The rest goes to your own Stellar account." },
] as const;

function RuleShares({ repayBps, reserveBps }: { repayBps: number; reserveBps: number }): ReactNode {
  const parts = [repayBps, reserveBps, BASIS_POINTS - repayBps - reserveBps];
  const shares = SHARES.map(({ label }, index) => ({ label, bps: parts[index] ?? 0 }));
  return (
    <>
      <div className="split-bar rule-bar" style={{ gridTemplateColumns: shares.map(({ bps }) => `${Math.max(bps, 1)}fr`).join(" ") }} aria-hidden="true">
        {shares.map(({ label, bps }, index) => (
          <span key={label} className={`tone-${index + 1}`} style={bps === 0 ? { opacity: 0 } : undefined} />
        ))}
      </div>
      <dl className="home-shares">
        {shares.map(({ label, bps }, index) => (
          <div key={label}>
            <dt>
              <i className={`tone-${index + 1}`} aria-hidden="true" />
              {label}
            </dt>
            <dd>{bps / 100}%</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ActivityCard({ activity, failed }: { activity: ActivityItem[]; failed?: { error: unknown; retry: () => void } }): ReactNode {
  const zone = useTimeZone();
  const payments = activity.filter(({ kind }) => kind !== "refusal");
  const refused = activity.length - payments.length;
  return (
    <section className="home-card home-activity" aria-labelledby="home-activity">
      <div className="home-card-head">
        <h2 id="home-activity">Activity</h2>
        {payments.length > 0 && <span className="home-card-meta">{payments.length === 1 ? "1 so far" : `${payments.length} so far`}</span>}
      </div>
      {failed ? (
        <ErrorState title="Your activity didn't load" error={failed.error} retry={failed.retry} />
      ) : payments.length > 0 ? (
        <div className="activity">
          {payments.slice(0, 3).map((item) => (
            <ActivityRow key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <div className="home-activity-empty">
          <span className="home-rule-icon">
            <Receipt className="i" aria-hidden="true" />
          </span>
          <b>No payments yet</b>
          <p>Every payment you send and every payment you get lands here, each with both chains' hashes.</p>
        </div>
      )}
      <div className="home-card-foot">
        {payments.length > 0 ? (
          <Link className="link" to="/app/activity">
            See every payment
            <ChevronRight className="i" aria-hidden="true" />
          </Link>
        ) : (
          <span />
        )}
        <span className="home-card-meta">
          {refused > 0 ? (
            <Link className="link" to={`/app/activity?show=${REFUSED_FILTER}`}>
              {refused === 1 ? "1 refused call" : `${refused} refused calls`}
            </Link>
          ) : (
            `Times in ${zoneName(zone)}`
          )}
        </span>
      </div>
    </section>
  );
}

function CreditPanel({ position, automatic }: { position: Position; automatic: RepayRule | null }): ReactNode {
  const zone = useTimeZone();
  const line = creditLine(position, automatic, Date.now(), zone);
  const fall = fallToFloor(position.health, position.minHealth);
  const borrowed = isPositive(position.debt);
  const health = position.health === null ? null : Number(position.health);
  const floor = Number(position.minHealth);
  return (
    <section className="home-card home-credit" aria-labelledby="home-credit">
      <div className="home-card-head">
        <h2 id="home-credit">Credit</h2>
        {health !== null && (health >= floor * 2 ? <Pill tone="done">Healthy</Pill> : <Pill tone="warn">{health >= floor ? "Near your floor" : "Under your floor"}</Pill>)}
      </div>
      <p className="home-figure">
        <b>{line.borrowed}</b>
        <span>USDC borrowed of a {line.limit} limit</span>
      </p>
      <span className="credit-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${line.used})` }} />
      </span>
      <dl className="home-facts">
        <div>
          <dt>Health</dt>
          <dd>{position.health ? `${money(position.health)}, floor ${money(position.minHealth)}` : healthText(position, "No debt to measure")}</dd>
        </div>
        <div>
          <dt>Rate</dt>
          <dd>{yearly(position.borrowRateYearly)} a year</dd>
        </div>
        <div>
          <dt>Can still borrow</dt>
          <dd>{position.creditBlockers.length > 0 ? "Paused for now" : `${money(position.credit)} USDC${position.creditLimitedBy === "pool" ? ", all the pool has left" : ""}`}</dd>
        </div>
        <div>
          <dt>Lent by</dt>
          <dd>
            <Link className="link" to="/docs/contracts">
              Blend v2.1 pool
            </Link>
          </dd>
        </div>
      </dl>
      <div className="home-credit-next">
        <b>Next repayment</b>
        <p>{line.next}</p>
      </div>
      {borrowed && fall !== null && (
        <p className="hint">
          XLM can fall {fall.toFixed(1)}% before health reaches your floor, if the debt stays at {owed(position.debt)} USDC.
        </p>
      )}
      <div className="home-card-foot">
        <Link className="link" to="/app/credit">
          Repay or withdraw
          <ChevronRight className="i" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

const QUESTIONS = [
  { to: "/docs/fund-a-payment", label: "Where does a payment's USDC come from?" },
  { to: "/docs/prices-and-health", label: "What happens if XLM falls?" },
  { to: "/docs/your-income-rule", label: "How does income repay the debt?" },
  { to: "/docs/receipts-and-activity", label: "How can anyone check a payment?" },
];

function QuestionsCard({ activity }: { activity: ActivityItem[] }): ReactNode {
  const sent = activity.filter((item) => item.kind === "payout" || (isTransfer(item) && item.direction === "out")).length;
  const received = activity.filter((item) => isTransfer(item) && item.direction === "in").length;
  return (
    <section className="home-card home-questions" aria-labelledby="home-questions">
      <div className="home-card-head">
        <h2 id="home-questions">Questions</h2>
      </div>
      <p className="home-card-lede">How Veltrin handles your money, in plain words.</p>
      <dl className="home-tiles">
        <div>
          <dt>Payments sent</dt>
          <dd>{sent}</dd>
        </div>
        <div>
          <dt>Payments received</dt>
          <dd>{received}</dd>
        </div>
      </dl>
      <ul className="home-links">
        {QUESTIONS.map(({ to, label }) => (
          <li key={to}>
            <Link to={to}>
              {label}
              <ChevronRight className="i" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="home-card-foot">
        <Link className="link" to="/docs">
          Open help
          <ChevronRight className="i" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}

/** The first screen after connecting: the vault's money and what comes next, then how it moves, its rule, activity and credit. */
export function OverviewBoard({
  vault,
  position,
  activity,
  schedules,
  invoices,
  automatic,
  activityFailed,
}: {
  vault: string;
  position: Position;
  activity: ActivityItem[];
  schedules: Schedule[];
  invoices: Invoice[];
  automatic: RepayRule | null;
  activityFailed?: { error: unknown; retry: () => void };
}): ReactNode {
  const attention = activity.filter(isTransfer).find(({ state }) => state === "ACTION_REQUIRED");
  return (
    <div className="overview">
      <section className="page-head">
        <div>
          <h1>{headline(position)}</h1>
          <p>{lede(position)}</p>
        </div>
        <NextAction position={position} attention={attention} />
      </section>
      {position.paused && (
        <div className="notice notice-warn ov-notice">
          <TriangleAlert className="i" aria-hidden="true" />
          <div>
            <b>Your rule is paused.</b>
            <p>
              Income waits at its invoice address until you resume it. <Link className="link" to="/app/rules">Open your rule</Link>
            </p>
          </div>
        </div>
      )}
      <LiquidationNotice position={position} className="ov-notice" />
      {!position.liquidating && <CreditPauseNotice prices={position.prices} className="ov-notice" />}
      <div className="home-grid">
        <MoneyCard position={position} schedules={schedules} invoices={invoices} />
        <VaultCard vault={vault} />
        <LoopCard position={position} activity={activity} />
        <RuleCard position={position} automatic={automatic} />
        <ActivityCard activity={activity} failed={activityFailed} />
        <CreditPanel position={position} automatic={automatic} />
        <QuestionsCard activity={activity} />
      </div>
    </div>
  );
}

const SKELETON_CARDS = [
  ["money", 334],
  ["vault", 334],
  ["loop", 388],
  ["rule", 388],
  ["activity", 400],
  ["credit", 400],
  ["questions", 400],
] as const;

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
        <div className="home-grid">
          {SKELETON_CARDS.map(([card, height]) => (
            <div key={card} className={`home-card home-${card}`}>
              <Skeleton width={150} height={22} />
              <Skeleton width="100%" height={height} radius={14} />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

export function Overview(): ReactNode {
  const { vault } = useSession();
  const position = usePosition(vault);
  const activity = useActivity(vault);
  const schedules = useSchedules(vault);
  const invoices = useInvoices(vault);
  const automatic = useRepayRule(vault);
  if (position.isError) return <ErrorState title="Your vault didn't load" error={position.error} retry={() => void position.refetch()} />;
  if (vault === null || !position.data || activity.isPending || schedules.isPending || invoices.isPending || automatic.isPending) return <OverviewSkeleton />;
  return (
    <OverviewBoard
      vault={vault}
      position={position.data}
      activity={activity.data ?? []}
      schedules={schedules.data ?? []}
      invoices={invoices.data ?? []}
      automatic={automatic.data?.rule ?? null}
      activityFailed={activity.isError ? { error: activity.error, retry: () => void activity.refetch() } : undefined}
    />
  );
}
