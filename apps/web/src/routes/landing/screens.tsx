import {
  ArrowDownLeft,
  ArrowLeftRight,
  BadgeCheck,
  ChevronRight,
  CircleCheck,
  ExternalLink,
  Landmark,
  Pause,
  PiggyBank,
  Receipt,
  ShieldCheck,
  Split,
  TrendingDown,
  Wallet,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Position } from "../../lib/api.ts";
import { baselines, crashes, demo, incomeFee, type CrashRun, type RecordedTx } from "../../lib/evidence.ts";
import { day, money, owed, percent, short } from "../../lib/format.ts";
import { usePosition } from "../../lib/queries.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { BaseTag, StellarTag } from "../../ui/brand.tsx";
import { ErrorState, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { DecryptedText } from "../../ui/bits/decrypted-text.tsx";
import { useSeen } from "./seen.ts";

function Label({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }): ReactNode {
  return (
    <p className="screen-label">
      <Icon className="i" aria-hidden="true" />
      {children}
    </p>
  );
}

/** A hash with its explorer link. Given `play`, it resolves once from scrambled characters when play turns true. */
function Proof({ tx, play }: { tx: RecordedTx; play?: boolean }): ReactNode {
  const text = short(tx.hash, 6, 4);
  return (
    <a className="hash link" href={tx.url} target="_blank" rel="noreferrer">
      {play === undefined ? text : <DecryptedText text={text} play={play} />}
      <ExternalLink className="i" aria-hidden="true" />
      <span className="sr-only">Open on {tx.chain}</span>
    </a>
  );
}

/** Subtracts decimal strings exactly, never below zero. */
function minus(left: string, right: string): string {
  const width = Math.max(left.split(".")[1]?.length ?? 0, right.split(".")[1]?.length ?? 0);
  const units = (value: string) => {
    const [whole = "0", fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(width, "0"));
  };
  const difference = units(left) - units(right);
  const text = (difference > 0n ? difference : 0n).toString().padStart(width + 1, "0");
  return width > 0 ? `${text.slice(0, -width)}.${text.slice(-width)}` : text;
}

function DebtLine(): ReactNode {
  const points = [
    { label: "Before", detail: day(demo.recordedAt), debt: demo.before.debt },
    { label: "Paid from credit", detail: `${demo.credit.amount} USDC to Base`, debt: demo.afterCredit.debt },
    { label: "Got paid", detail: `${money(demo.income.amount)} USDC from Base`, debt: demo.afterIncome.debt },
  ];
  const ticks = [0, 10, 20, 30];
  const x = (index: number) => ((index + 0.5) * 100) / points.length;
  const y = (value: number) => 8 + (1 - value / 30) * 84;
  const drop = minus(demo.afterCredit.debt, demo.afterIncome.debt);
  const at = (index: number) => {
    const point = points[index];
    return point ? `${x(index)} ${y(Number(point.debt))}` : "";
  };
  return (
    <figure className="debt-art">
      <div className="debt-plot" role="img" aria-label={`Debt went from ${owed(demo.before.debt)} to ${owed(demo.afterCredit.debt)} after paying from credit, then down ${owed(drop)} to ${owed(demo.afterIncome.debt)} when income landed.`}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((tick) => (
            <line key={tick} className="grid-line" x1="0" x2="100" y1={y(tick)} y2={y(tick)} />
          ))}
          <path className="debt-up" d={`M${at(0)} L${at(1)}`} />
          <path className="debt-down" d={`M${at(1)} L${at(2)}`} />
        </svg>
        {ticks.map((tick) => (
          <span key={tick} className="tick" style={{ top: `${y(tick)}%` }} aria-hidden="true">
            {tick}
          </span>
        ))}
        {points.map((point, index) => (
          <span key={point.label} className={index === points.length - 1 ? "debt-point last" : "debt-point"} style={{ left: `${x(index)}%`, top: `${y(Number(point.debt))}%` }} aria-hidden="true">
            <b>{owed(point.debt)}</b>
          </span>
        ))}
      </div>
      <ol className="debt-axis">
        {points.map((point) => (
          <li key={point.label}>
            <b>{point.label}</b>
            <span>{point.detail}</span>
          </li>
        ))}
      </ol>
      <div className="debt-chips">
        <div className="chip">
          <div className="line">
            <ArrowDownLeft className="i" aria-hidden="true" />
            <b>Got paid {money(demo.income.split.received, 4)} USDC</b>
            <Pill tone="split">Split by your rule</Pill>
          </div>
          <div className="split-bar" style={{ gridTemplateColumns: `${demo.income.split.repaid}fr ${demo.income.split.reserved}fr ${demo.income.split.released}fr` }}>
            <span className="tone-1" />
            <span className="tone-2" />
            <span className="tone-3" />
          </div>
          <div className="split-key">
            <span>
              <i className="tone-1" />
              {money(demo.income.split.repaid, 5)} repaid
            </span>
            <span>
              <i className="tone-2" />
              {money(demo.income.split.reserved, 5)} reserved
            </span>
            <span>
              <i className="tone-3" />
              {money(demo.income.split.released, 5)} to you
            </span>
          </div>
        </div>
        <div className="chip">
          <div className="line">
            <TrendingDown className="i" aria-hidden="true" />
            <b className="key-figure">Debt down {owed(drop)}</b>
          </div>
          <span className="muted">The owner signed nothing for it.</span>
        </div>
      </div>
    </figure>
  );
}

export function IncomeRepays(): ReactNode {
  return (
    <section className="screen screen-income" aria-labelledby="income-claim">
      <div className="stack-grid">
        <div className="screen-copy centered">
          <Label icon={ArrowDownLeft}>Income repays</Label>
          <h2 id="income-claim">Get paid and the debt pays itself down.</h2>
          <p className="screen-line">Income that lands from Base or Arbitrum is split by your rule the moment it arrives. This is the demo vault's debt across one payment out and one payment back.</p>
        </div>
        <DebtLine />
      </div>
    </section>
  );
}

function RuleRow({ icon: Icon, label, bps, tone }: { icon: LucideIcon; label: string; bps: number; tone: 1 | 2 | 3 }): ReactNode {
  return (
    <div className="rule-row">
      <div className="rule-row-head">
        <span>
          <Icon className="i" aria-hidden="true" />
          {label}
        </span>
        <span className="rule-bps">
          <b>{bps.toLocaleString("en-US")}</b> bps
          <small>{percent(bps)}</small>
        </span>
      </div>
      <div className="rule-track" aria-hidden="true">
        <span className={`tone-${tone}`} style={{ width: `${bps / 100}%` }} />
      </div>
    </div>
  );
}

/** Screen 4. The rule as the demo vault holds it now, read live from the contract. */
function RuleBuilder({ position }: { position: Position }): ReactNode {
  const rule = position.rule;
  if (!rule) return <ErrorState title="The demo vault has no rule set" error={new Error("Its owner hasn't set a split yet.")} />;
  const toYou = 10_000 - rule.repayBps - rule.reserveBps;
  const example = 10;
  return (
    <div className="rule-art">
      <div className="rule-art-head">
        <b>Your rule</b>
        {position.paused ? <Pill tone="warn" icon={Pause}>Paused</Pill> : <Pill tone="done">Active</Pill>}
      </div>
      <RuleRow icon={Landmark} label="Repay debt" bps={rule.repayBps} tone={1} />
      <RuleRow icon={PiggyBank} label="Keep in reserve" bps={rule.reserveBps} tone={2} />
      <RuleRow icon={Wallet} label="Send to you" bps={toYou} tone={3} />
      <div className="rule-cap">
        <span>Most one payment repays</span>
        <b>{money(rule.maxRepay)} USDC</b>
      </div>
      <div className="rule-preview">
        <span className="muted">A {example}.00 USDC payment splits into</span>
        <b>
          {money(String((example * rule.repayBps) / 10_000))} repaid, {money(String((example * rule.reserveBps) / 10_000))} reserved, {money(String((example * toYou) / 10_000))} to you
        </b>
      </div>
    </div>
  );
}

export function YourRule(): ReactNode {
  const position = usePosition(DEMO_VAULT);
  return (
    <section className="screen screen-rule" aria-labelledby="rule-claim">
      <div className="split-grid flip">
        <div className="art-panel">
          {position.isError ? (
            <ErrorState title="The rule didn't load" error={position.error} retry={() => void position.refetch()} />
          ) : position.data ? (
            <RuleBuilder position={position.data} />
          ) : (
            <div className="rule-art" aria-busy="true">
              {[0, 1, 2, 3].map((row) => (
                <Skeleton key={row} width="100%" height={52} radius={10} />
              ))}
            </div>
          )}
        </div>
        <div className="screen-copy">
          <Label icon={Split}>Your rule</Label>
          <h2 id="rule-claim">You decide the split: repay, reserve, spend.</h2>
          <p className="screen-line">Set it once in basis points and cap what one payment can repay. Pause it any time and income waits in the vault.</p>
          <Link className="link" to="/app/rules">
            Set your rule
            <ChevronRight className="i" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}

/** Screen 5. The recorded receipt of the demo vault's income, with every hash on its own explorer. */
function ReceiptArt(): ReactNode {
  const { income } = demo;
  const [ref, seen] = useSeen<HTMLElement>();
  return (
    <article ref={ref} className="receipt-art" aria-label="Receipt for the demo vault's income">
      <header>
        <span className="receipt-icon">
          <Receipt className="i" aria-hidden="true" />
        </span>
        <div>
          <b>Got paid {money(income.amount)} USDC</b>
          <small>
            {day(demo.recordedAt)}, receipt {short(income.transfer, 8, 4)}
          </small>
        </div>
        <Pill tone="done" icon={BadgeCheck}>
          Settled
        </Pill>
      </header>
      <dl className="kv">
        <div>
          <dt>Sent on Base</dt>
          <dd>{money(income.amount, 4)}</dd>
        </div>
        <div>
          <dt>Circle's fee</dt>
          <dd>{owed(incomeFee, 4)}</dd>
        </div>
        <div>
          <dt>Arrived in the vault</dt>
          <dd>{money(income.split.received, 4)}</dd>
        </div>
        <div>
          <dt>Split by the rule</dt>
          <dd>
            {money(income.split.repaid, 5)} / {money(income.split.reserved, 5)} / {money(income.split.released, 5)}
          </dd>
        </div>
      </dl>
      <ol className="receipt-hashes">
        <li>
          <span className="rh-step">
            <BaseTag />
            Burned on Base
          </span>
          <Proof tx={income.burn} />
        </li>
        <li>
          <span className="rh-step">
            <StellarTag />
            Minted on Stellar
          </span>
          <Proof tx={income.mint} />
        </li>
        <li>
          <span className="rh-step">
            <StellarTag />
            Split by the vault
          </span>
          <Proof tx={income.allocation} play={seen} />
        </li>
      </ol>
    </article>
  );
}

export function Settlement(): ReactNode {
  return (
    <section className="screen screen-receipt" aria-labelledby="receipt-claim">
      <div className="receipt-grid">
        <div className="screen-copy">
          <Label icon={Receipt}>Settlement you can check</Label>
          <h2 id="receipt-claim">Every payment ends in a receipt with both chains' hashes.</h2>
          <p className="screen-line">Nothing is called paid until it is delivered. Open each hash on the chain's own explorer and check it yourself.</p>
        </div>
        <ReceiptArt />
      </div>
    </section>
  );
}

function CrashRow({ row }: { row: CrashRun }): ReactNode {
  const nothing = row.state === "SOURCE_REJECTED";
  return (
    <tr>
      <th scope="row">
        <span className="crash-what">
          {row.direction === "out" ? <BaseTag label="To Base" /> : <StellarTag label="From Base" />}
          {row.what}
        </span>
      </th>
      <td className="r">{money(row.left, 6)}</td>
      <td className="r">{row.delivered === null ? "None" : money(row.delivered, 6)}</td>
      <td>
        <Pill tone={nothing ? "split" : "done"} icon={nothing ? ShieldCheck : CircleCheck}>
          {row.outcome}
        </Pill>
      </td>
      <td className="crash-proof">
        <Proof tx={row.burn} />
        {row.mint && <Proof tx={row.mint} />}
      </td>
    </tr>
  );
}

export function SurvivesFailure(): ReactNode {
  const runs = [...crashes, ...baselines];
  return (
    <section className="screen screen-crash" aria-labelledby="crash-claim">
      <div className="stack-grid wide">
        <div className="screen-copy">
          <Label icon={Zap}>Survives failure</Label>
          <h2 id="crash-claim">Kill the worker mid-payment and nothing is paid twice.</h2>
          <p className="screen-line">Each row is a run on testnet where the worker was killed or raced, and where every unit ended up. USDC, six decimals.</p>
        </div>
        <div className="crash-card">
          <table className="table crash-table">
            <caption className="sr-only">Measured crash runs on testnet</caption>
            <thead>
              <tr>
                <th scope="col">What we did</th>
                <th scope="col" className="r">
                  Left the source
                </th>
                <th scope="col" className="r">
                  Arrived
                </th>
                <th scope="col">Result</th>
                <th scope="col">Proof</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((row) => (
                <CrashRow key={row.gate} row={row} />
              ))}
            </tbody>
          </table>
          <p className="crash-note">
            <ArrowLeftRight className="i" aria-hidden="true" />
            Where less arrived than left, the gap is Circle's fee for a fast transfer, shown on each receipt. Recorded {day(crashes[0]!.recordedAt)}.
          </p>
        </div>
      </div>
    </section>
  );
}
