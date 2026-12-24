import {
  ArrowDownLeft,
  ArrowLeftRight,
  BadgeCheck,
  ChevronRight,
  Code,
  CircleCheck,
  Clock,
  Coins,
  ExternalLink,
  Landmark,
  Pause,
  PiggyBank,
  Receipt,
  ShieldCheck,
  Split,
  TrendingDown,
  Wallet,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Position } from "../../lib/api.ts";
import { baselines, crashes, demo, incomeFee, muxed, type CrashRun, type RecordedTx } from "../../lib/evidence.ts";
import { compare, day, money, owed, percent, short } from "../../lib/format.ts";
import { useActivity, usePosition } from "../../lib/queries.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { FooterBand, REPO_URL } from "../../shell/public-shell.tsx";
import { Avatar } from "../../ui/avatar.tsx";
import { BaseTag, StellarTag } from "../../ui/brand.tsx";
import { ErrorState, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";

function Label({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }): ReactNode {
  return (
    <p className="screen-label">
      <Icon className="i" aria-hidden="true" />
      {children}
    </p>
  );
}

function Proof({ tx }: { tx: RecordedTx }): ReactNode {
  return (
    <a className="hash link" href={tx.url} target="_blank" rel="noreferrer">
      {short(tx.hash, 6, 4)}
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

const EXAMPLE = "60";

/** Screen 2. A 60 USDC payment against the demo vault as it is right now: cash first, then credit. */
function PayReview({ position }: { position: Position }): ReactNode {
  const fromCash = compare(position.cash, EXAMPLE) >= 0 ? EXAMPLE : position.cash;
  const fromCredit = minus(EXAMPLE, fromCash);
  const creditLeft = minus(position.credit, fromCredit);
  const debtAfter = (Number(position.debt) + Number(fromCredit)).toFixed(7);
  const recipient = "0xBcbf67138Ea52CDd06E80F9403dE60B512C28C96";
  return (
    <div className="review-art">
      <div className="ra-head">
        <span className="ra-title">
          <b>{EXAMPLE}.00 USDC</b> to <span className="nw">{short(recipient)}</span>
        </span>
        <Pill tone="split">Example payment</Pill>
      </div>
      <div className="ra-recipient">
        <Avatar address={recipient} size={40} />
        <div>
          <code>{recipient}</code>
          <small>
            <BaseTag label="Base Sepolia" />
          </small>
        </div>
      </div>
      <div className="ra-gauge">
        <div className="ra-gauge-top">
          <b>Credit used by this payment</b>
          <span>from the demo vault's live credit</span>
        </div>
        <div className="bar" style={{ gridTemplateColumns: `${Math.max(Number(position.debt), 0.5)}fr ${Math.max(Number(fromCredit), 0.5)}fr ${Math.max(Number(creditLeft), 0.5)}fr` }} role="img" aria-label={`Debt now ${owed(position.debt)}, this payment ${owed(fromCredit)}, credit left ${money(creditLeft)} USDC`}>
          <span />
          <span />
          <span />
        </div>
        <div className="bar-key">
          <div>
            <b>{owed(position.debt)}</b>Debt now
          </div>
          <div>
            <b>+{owed(fromCredit)}</b>This payment
          </div>
          <div>
            <b>{money(creditLeft)}</b>Credit left
          </div>
        </div>
      </div>
      <dl className="kv ra-rows">
        <div>
          <dt>
            <Wallet className="i" aria-hidden="true" />
            From cash
          </dt>
          <dd>{money(fromCash)}</dd>
        </div>
        <div>
          <dt>
            <Landmark className="i" aria-hidden="true" />
            From credit
          </dt>
          <dd>{owed(fromCredit)}</dd>
        </div>
        <div>
          <dt>
            <TrendingDown className="i" aria-hidden="true" />
            Debt after
          </dt>
          <dd>{owed(debtAfter)}</dd>
        </div>
      </dl>
      <p className="ra-fine">
        <Clock className="i" aria-hidden="true" />
        Circle's fee is added in the real quote. Nothing moves until the owner signs.
      </p>
    </div>
  );
}

function PayReviewSkeleton(): ReactNode {
  return (
    <div className="review-art" aria-busy="true">
      <Skeleton width="70%" height={28} />
      <Skeleton width="100%" height={68} radius={14} />
      <Skeleton width="100%" height={110} radius={14} />
      <Skeleton width="100%" height={96} radius={14} />
    </div>
  );
}

export function PayFromCredit(): ReactNode {
  const position = usePosition(DEMO_VAULT);
  return (
    <section className="screen screen-pay" id="how" aria-labelledby="pay-claim">
      <div className="split-grid">
        <div className="screen-copy">
          <Label icon={Coins}>Pay from credit</Label>
          <h2 id="pay-claim">Pay a Base invoice with credit from your Stellar assets.</h2>
          <p className="screen-line">Cash goes first and credit covers the rest. Your XLM stays where it is, and the quote shows the debt before you sign.</p>
          <Link className="link" to="/demo">
            Try it on the demo vault
            <ChevronRight className="i" aria-hidden="true" />
          </Link>
        </div>
        <div className="art-panel">
          {position.isError ? <ErrorState title="The demo vault didn't load" error={position.error} retry={() => void position.refetch()} /> : position.data ? <PayReview position={position.data} /> : <PayReviewSkeleton />}
        </div>
      </div>
    </section>
  );
}

/** Screen 3. The demo vault's recorded debt, across one payment from credit and one income. */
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
          <p className="screen-line">Income that lands from Base is split by your rule as it arrives. This is the demo vault's debt across one payment out and one payment back.</p>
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
  return (
    <article className="receipt-art" aria-label="Receipt for the demo vault's income">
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
          <Proof tx={income.allocation} />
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

/** Screen 7. One plain picture of the vault, the two chains and the 2026 releases between them. */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string[];
  lines?: string[];
  mono?: string;
  tone?: "key" | "bridge";
  center?: boolean;
}

interface Layout {
  w: number;
  h: number;
  chains: { x: number; y: number; w: number; h: number; name: string; nameBelow?: boolean }[];
  boxes: Box[];
  out: string[];
  back: string[];
  links: string[];
}

const VAULT = { title: ["Your vault"], lines: ["Soroban contract, owner-only", "pays out, splits income"], mono: short(DEMO_VAULT, 4, 4), tone: "key" as const };
const BLEND = { title: ["Blend pool"], lines: ["XLM collateral, USDC credit", "Reflector and RedStone prices"] };
const CCTP = { title: ["Circle", "CCTP V2"], tone: "bridge" as const, center: true };
const W_ADDRESS = { title: ["W address"], lines: ["vault plus invoice ID", "CAP-84"], mono: short(muxed.address, 4, 6) };

const WIDE_DIAGRAM: Layout = {
  w: 1000,
  h: 440,
  chains: [
    { x: 20, y: 20, w: 560, h: 400, name: "Stellar, protocol 30" },
    { x: 760, y: 20, w: 220, h: 400, name: "Base" },
  ],
  boxes: [
    { ...VAULT, x: 48, y: 96, w: 250, h: 132 },
    { ...BLEND, x: 48, y: 262, w: 250, h: 132 },
    { title: ["Invoice collection"], lines: ["one C contract per invoice", "sweeps only to the vault"], x: 330, y: 96, w: 222, h: 132 },
    { ...W_ADDRESS, x: 330, y: 262, w: 222, h: 132 },
    { ...CCTP, x: 604, y: 168, w: 132, h: 104 },
    { title: ["Recipient"], lines: ["gets USDC on Base"], x: 784, y: 96, w: 172, h: 132 },
    { title: ["Payer"], lines: ["pays an invoice", "from any Base wallet"], x: 784, y: 262, w: 172, h: 132 },
  ],
  out: ["M173 96 C 173 40, 670 40, 670 168", "M736 196 C 760 196, 760 162, 784 162"],
  back: ["M784 328 C 760 328, 760 244, 736 244", "M604 220 C 580 220, 576 162, 552 162", "M330 162 L 298 162"],
  links: ["M173 228 L 173 262", "M330 328 C 314 328, 314 200, 298 200"],
};

const TALL_DIAGRAM: Layout = {
  w: 380,
  h: 966,
  chains: [
    { x: 12, y: 12, w: 356, h: 212, name: "Base" },
    { x: 12, y: 388, w: 356, h: 566, name: "Stellar, protocol 30", nameBelow: true },
  ],
  boxes: [
    { title: ["Recipient"], lines: ["gets USDC", "on Base"], x: 32, y: 66, w: 150, h: 138 },
    { title: ["Payer"], lines: ["pays an invoice", "from a Base wallet"], x: 198, y: 66, w: 150, h: 138 },
    { ...CCTP, x: 120, y: 264, w: 140, h: 84 },
    { ...VAULT, x: 32, y: 442, w: 316, h: 132 },
    { ...W_ADDRESS, lines: ["vault plus", "invoice ID"], x: 32, y: 606, w: 150, h: 138 },
    { title: ["Invoice", "collection"], lines: ["one per invoice"], x: 198, y: 606, w: 150, h: 138 },
    { ...BLEND, x: 32, y: 776, w: 316, h: 128 },
  ],
  out: ["M150 442 L 150 348", "M150 264 C 150 236, 107 232, 107 204"],
  back: ["M273 204 C 273 232, 230 236, 230 264", "M230 348 C 230 384, 358 380, 358 470 L 358 660 C 358 675, 352 675, 348 675", "M265 606 L 265 574"],
  links: ["M107 606 L 107 574", "M190 574 L 190 776"],
};

function DiagramBox({ box }: { box: Box }): ReactNode {
  const left = box.center ? box.x + box.w / 2 : box.x + 20;
  const anchor = box.center ? "middle" : "start";
  const top = box.center ? box.y + box.h / 2 - (box.title.length - 1) * 13 + 6 : box.y + 34;
  return (
    <g>
      <rect className={`dg-box ${box.tone ? `dg-${box.tone}` : ""}`} x={box.x} y={box.y} width={box.w} height={box.h} rx="16" />
      {box.title.map((line, index) => (
        <text key={line} className="dg-title" x={left} y={top + index * 24} textAnchor={anchor}>
          {line}
        </text>
      ))}
      {box.lines?.map((line, index) => (
        <text key={line} className="dg-sub" x={left} y={top + (box.title.length - 1) * 24 + 26 + index * 22} textAnchor={anchor}>
          {line}
        </text>
      ))}
      {box.mono && (
        <text className="dg-mono" x={left} y={box.y + box.h - 20}>
          {box.mono}
        </text>
      )}
    </g>
  );
}

function DiagramSvg({ layout, className }: { layout: Layout; className: string }): ReactNode {
  return (
    <svg className={className} viewBox={`0 0 ${layout.w} ${layout.h}`} role="img" aria-label="Your vault on Stellar borrows from a Blend pool and pays out through Circle CCTP to a recipient on Base. Income from a payer on Base comes back through CCTP into a per-invoice collection contract that sweeps to the vault, or straight to the vault's W address.">
      {layout.chains.map((chain) => (
        <g key={chain.name}>
          <rect className="dg-chain" x={chain.x} y={chain.y} width={chain.w} height={chain.h} rx="22" />
          <text className="dg-chain-name" x={chain.x + 22} y={chain.nameBelow ? chain.y + chain.h - 22 : chain.y + 36}>
            {chain.name}
          </text>
        </g>
      ))}
      {layout.links.map((d) => (
        <path key={d} className="dg-link" d={d} />
      ))}
      {layout.out.map((d) => (
        <path key={d} className="dg-out" d={d} />
      ))}
      {layout.back.map((d) => (
        <path key={d} className="dg-back" d={d} />
      ))}
      {layout.boxes.map((box) => (
        <DiagramBox key={box.title.join(" ")} box={box} />
      ))}
    </svg>
  );
}

function Diagram(): ReactNode {
  return (
    <figure className="diagram">
      <DiagramSvg layout={WIDE_DIAGRAM} className="dg-wide" />
      <DiagramSvg layout={TALL_DIAGRAM} className="dg-tall" />
      <figcaption className="diagram-key">
        <span>
          <i className="key-out" />
          Payment out, burned on Stellar, minted on Base
        </span>
        <span>
          <i className="key-back" />
          Income back, burned on Base, split in the vault
        </span>
        <a className="link" href={muxed.transfer.url} target="_blank" rel="noreferrer">
          A W address transfer on testnet
          <ExternalLink className="i" aria-hidden="true" />
        </a>
      </figcaption>
    </figure>
  );
}

export function BuiltOnStellar(): ReactNode {
  return (
    <section className="screen screen-built" aria-labelledby="built-claim">
      <div className="stack-grid wide">
        <div className="screen-copy centered">
          <Label icon={Workflow}>Built on Stellar's 2026 releases</Label>
          <h2 id="built-claim">CCTP, Blend, W addresses and Soroban vaults, in one picture.</h2>
          <p className="screen-line">Your vault is a Soroban contract. Blend lends against it, and Circle CCTP moves USDC to and from Base.</p>
        </div>
        <Diagram />
      </div>
    </section>
  );
}

export function Closing(): ReactNode {
  const activity = useActivity(DEMO_VAULT);
  const settled = activity.data?.filter(({ state }) => state === "RECONCILED").length;
  return (
    <section className="screen screen-close" aria-labelledby="close-claim">
      <FooterBand>
        <div className="band-body">
          <p className="screen-label band-label">
            <ShieldCheck className="i" aria-hidden="true" />
            No sign-up
          </p>
          <h2 id="close-claim" className="band-claim">
            Start with the demo, no sign-up.
          </h2>
          <p className="band-line">
            The demo vault is funded on testnet{settled ? ` and has settled ${settled} transfers` : ""}. Watch it, or connect your own wallet and create a vault in one transaction.
          </p>
          <div className="band-cta">
            <Link className="btn btn-signal btn-lg" to="/demo">
              Open the demo
            </Link>
            <a className="btn btn-quiet btn-lg" href={REPO_URL} target="_blank" rel="noreferrer">
              <Code className="i" aria-hidden="true" />
              Read the source
            </a>
          </div>
        </div>
      </FooterBand>
    </section>
  );
}
