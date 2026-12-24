import { ArrowLeftRight, CalendarClock, CircleCheck, ExternalLink, FileText, Landmark, Network, Radio, Repeat, Sheet } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router";
import { fileUrl, type Chain } from "../../lib/api.ts";
import { day, money, short } from "../../lib/format.ts";
import { scheduledRun, threePlans, type PlanOption, type RecordedTx } from "../../lib/evidence.ts";
import { useActivity, useChains, useInvoices, usePosition } from "../../lib/queries.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { REPO_URL } from "../../shell/public-shell.tsx";
import { AnimatedContent } from "../../ui/bits/animated-content.tsx";
import { CountUp } from "../../ui/bits/count-up.tsx";
import { ScrollReveal } from "../../ui/bits/scroll-reveal.tsx";
import { SpotlightCard } from "../../ui/bits/spotlight-card.tsx";
import { BrandWordmark, ChainTag, Logo, Mark, type LogoName } from "../../ui/brand.tsx";
import { Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { useSeen } from "./seen.ts";

function Label({ icon: Icon, children }: { icon: typeof Network; children: ReactNode }): ReactNode {
  return (
    <p className="screen-label">
      <Icon className="i" aria-hidden="true" />
      {children}
    </p>
  );
}

function TxLink({ tx, label }: { tx: RecordedTx; label: string }): ReactNode {
  return (
    <a className="tx-link" href={tx.url} target="_blank" rel="noreferrer">
      {label} on {tx.chain} <code>{short(tx.hash, 4, 4)}</code>
      <ExternalLink className="i" aria-hidden="true" />
    </a>
  );
}

const shortName = (chain: Chain): string => chain.name.replace(/ Sepolia$/, "");
const LOGO: Partial<Record<string, LogoName>> = { "base-sepolia": "base", "ethereum-sepolia": "ethereum" };

/** Screen 2. The problem, read a word at a time. */
export function Statement(): ReactNode {
  return (
    <section className="screen statement" aria-label="Why Veltrin">
      <ScrollReveal as="p" className="statement-text">
        You get paid in USDC on one chain, and the next bill wants USDC on another. The fast way to cover it has been selling something you meant to keep. Veltrin pays from your cash, a sale, or credit against what you hold, and the next payment you receive pays the credit back.
      </ScrollReveal>
    </section>
  );
}

function HubNode({ chain, x, y }: { chain: Chain; x: number; y: number }): ReactNode {
  const logo = LOGO[chain.key];
  return (
    <span className="hub-node" style={{ left: `${x}%`, top: `${y}%` }}>
      <span className="hub-disc">{logo ? <Logo name={logo} size={22} decorative /> : <b>{chain.name[0]}</b>}</span>
      <span className="hub-name">{shortName(chain)}</span>
    </span>
  );
}

const HUB_W = 800;
const HUB_H = 360;
const spread = (count: number, index: number): number => (count === 1 ? 50 : 18 + (64 * index) / (count - 1));

/** Lines from every proven income chain into the vault, and from the vault out to every proven payout chain. */
function Hub({ chains }: { chains: Chain[] }): ReactNode {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const income = chains.filter(({ income }) => income);
  const payout = chains.filter(({ payout }) => payout);
  const center = { x: HUB_W / 2, y: HUB_H / 2 };
  const line = (from: { x: number; y: number }, to: { x: number; y: number }) => `M${from.x} ${from.y} C ${(from.x + to.x) / 2} ${from.y}, ${(from.x + to.x) / 2} ${to.y}, ${to.x} ${to.y}`;
  const left = income.map((chain, index) => ({ chain, x: 9, y: spread(income.length, index) }));
  const right = payout.map((chain, index) => ({ chain, x: 91, y: spread(payout.length, index) }));
  const toPoint = ({ x, y }: { x: number; y: number }) => ({ x: (x * HUB_W) / 100, y: (y * HUB_H) / 100 });
  return (
    <div ref={ref} className={`hub ${seen ? "drawn" : ""}`} role="img" aria-label={`Income comes from ${income.map(shortName).join(" and ")} into your vault on Stellar. Payouts go to ${payout.map(shortName).join(", ")}.`}>
      <svg viewBox={`0 0 ${HUB_W} ${HUB_H}`} preserveAspectRatio="none" aria-hidden="true">
        {left.map((node, index) => (
          <path key={`in-${node.chain.key}`} className="hub-line in" d={line({ ...toPoint(node), x: toPoint(node).x + 28 }, { x: center.x - 52, y: center.y })} style={{ "--n": index } as CSSProperties} />
        ))}
        {right.map((node, index) => (
          <path key={`out-${node.chain.key}`} className="hub-line out" d={line({ x: center.x + 52, y: center.y }, { ...toPoint(node), x: toPoint(node).x - 28 })} style={{ "--n": index + left.length } as CSSProperties} />
        ))}
      </svg>
      {left.map(({ chain, x, y }) => (
        <HubNode key={`in-${chain.key}`} chain={chain} x={x} y={y} />
      ))}
      <span className="hub-vault" style={{ left: "50%", top: "50%" }}>
        <Mark size={30} />
        <b>Your vault</b>
        <small>Stellar testnet</small>
      </span>
      {right.map(({ chain, x, y }) => (
        <HubNode key={`out-${chain.key}`} chain={chain} x={x} y={y} />
      ))}
    </div>
  );
}

/** Screen 3. The hub, drawn from the API's chain registry, so it only ever shows proven routes. */
export function ChainHub(): ReactNode {
  const chains = useChains();
  const proven = chains.data?.filter(({ income, payout }) => income || payout) ?? [];
  return (
    <section className="screen screen-hub" aria-labelledby="hub-claim">
      <div className="stack-grid wide">
        <div className="screen-copy centered">
          <Label icon={Network}>Every chain your clients use</Label>
          <h2 id="hub-claim">Get paid on Base or Arbitrum. Pay out on Base, Arbitrum or Ethereum.</h2>
          <p className="screen-line">
            Income lands in an invoice address on Stellar and goes into your vault. Payouts leave through Circle CCTP and arrive as native USDC. A chain is offered only after a real transfer on it.
          </p>
        </div>
        <AnimatedContent className="hub-card">
          {chains.data ? <Hub chains={proven} /> : <Skeleton width="100%" height={300} radius={20} />}
          {chains.data && (
            <ul className="hub-proof">
              {proven.map((chain) => (
                <li key={chain.key}>
                  <ChainTag chain={chain.key} label={chain.name} />
                  {chain.evidence.payout && (
                    <a href={`${REPO_URL}/blob/main/${chain.evidence.payout}`} target="_blank" rel="noreferrer">
                      payout proof
                    </a>
                  )}
                  {chain.evidence.income && (
                    <a href={`${REPO_URL}/blob/main/${chain.evidence.income}`} target="_blank" rel="noreferrer">
                      income proof
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </AnimatedContent>
      </div>
    </section>
  );
}

const PLAN_TITLE: Record<PlanOption["kind"], { title: string; icon: typeof Repeat }> = {
  sell: { title: "Sell some XLM", icon: ArrowLeftRight },
  credit: { title: "Borrow against it", icon: Landmark },
  sell_and_credit: { title: "Half and half", icon: Repeat },
};

function PlanCard({ plan, chosen }: { plan: PlanOption; chosen: boolean }): ReactNode {
  const { title, icon: Icon } = PLAN_TITLE[plan.kind];
  const borrows = Number(plan.borrowed) > 0;
  const pair = Number(plan.saleCost);
  return (
    <article className={`plan-card ${chosen ? "chosen" : ""}`}>
      <header>
        <span className="plan-icon">
          <Icon className="i" aria-hidden="true" />
        </span>
        <b>{title}</b>
        {chosen && <Pill tone="done">Paid</Pill>}
      </header>
      <dl className="kv">
        <div>
          <dt>Sells</dt>
          <dd>{plan.sold ? `${money(plan.sold.amount)} XLM for about ${money(plan.sold.expected)} USDC` : "Nothing"}</dd>
        </div>
        <div>
          <dt>Borrows</dt>
          <dd>{borrows ? `${money(plan.borrowed)} USDC` : "Nothing"}</dd>
        </div>
        <div>
          <dt>Debt</dt>
          <dd>{borrows ? `${money(plan.debtBefore)} to ${money(plan.debtAfter)} USDC` : `Stays ${money(plan.debtBefore)} USDC`}</dd>
        </div>
        <div>
          <dt>XLM still held</dt>
          <dd>{money(plan.collateralAfter)}</dd>
        </div>
        {plan.sold && (
          <div>
            <dt>Against the pool's price</dt>
            <dd>{pair <= 0 ? `${money(String(-pair))} USDC better` : `${money(plan.saleCost)} USDC worse`}</dd>
          </div>
        )}
      </dl>
    </article>
  );
}

/** Screen 4. The three plans one real payment was quoted with, side by side. */
export function SellOrBorrow(): ReactNode {
  return (
    <section className="screen screen-plans" aria-labelledby="plans-claim">
      <div className="stack-grid wide">
        <div className="screen-copy centered">
          <Label icon={ArrowLeftRight}>Sell or borrow</Label>
          <h2 id="plans-claim">Sell, borrow, or both. You see each before you sign.</h2>
          <p className="screen-line">
            One real payment, {money(threePlans.recipientGets)} USDC to Arbitrum, quoted three ways from a vault holding XLM. Each plan shows what it sells, what it borrows and what you keep. The owner paid with half and half.
          </p>
        </div>
        <AnimatedContent className="plans">
          {threePlans.options.map((plan) => (
            <PlanCard key={plan.kind} plan={plan} chosen={plan.kind === threePlans.chosen} />
          ))}
        </AnimatedContent>
        <p className="proof-line">
          {money(threePlans.recipientGot)} USDC arrived. <TxLink tx={threePlans.burnTx} label="Sold, borrowed and burned" /> <TxLink tx={threePlans.mintTx} label="Minted" />
        </p>
      </div>
    </section>
  );
}

/** Screen 7. A real invoice's PDF, and a scheduled run that paid one. */
export function InvoicesAndSchedules(): ReactNode {
  const invoices = useInvoices(DEMO_VAULT);
  const invoice = invoices.data?.find(({ status }) => status === "paid") ?? invoices.data?.[0];
  return (
    <section className="screen screen-billing" aria-labelledby="billing-claim">
      <div className="stack-grid wide">
        <div className="screen-copy centered">
          <Label icon={FileText}>Invoices and schedules</Label>
          <h2 id="billing-claim">Send an invoice. Pay rent on a schedule.</h2>
          <p className="screen-line">
            Every invoice has its own address, a PDF and a line in your CSV. A schedule pays the same person on the same day each week or month, from the same review, and waits for your signature each time.
          </p>
        </div>
        <div className="billing">
          <AnimatedContent className="invoice-paper">
            {invoice ? (
              <>
                <header>
                  <Mark size={22} />
                  <span>Invoice</span>
                </header>
                <b className="invoice-title">{invoice.title}</b>
                <dl className="kv">
                  <div>
                    <dt>Amount</dt>
                    <dd>{money(invoice.amount)} USDC</dd>
                  </div>
                  <div>
                    <dt>Due</dt>
                    <dd>{invoice.dueOn ? day(invoice.dueOn) : "On receipt"}</dd>
                  </div>
                  <div>
                    <dt>Pay from</dt>
                    <dd>{invoice.network}</dd>
                  </div>
                  <div>
                    <dt>Pays into</dt>
                    <dd>
                      <code>{short(invoice.collection, 4, 4)}</code>
                    </dd>
                  </div>
                </dl>
                <footer>
                  <a className="btn btn-quiet btn-sm" href={fileUrl(`/invoices/${invoice.id}.pdf`)} target="_blank" rel="noreferrer">
                    <FileText className="i" aria-hidden="true" />
                    Open the PDF
                  </a>
                  <a className="btn btn-quiet btn-sm" href={fileUrl(`/vaults/${DEMO_VAULT}/invoices.csv`)}>
                    <Sheet className="i" aria-hidden="true" />
                    All invoices as CSV
                  </a>
                </footer>
              </>
            ) : (
              <Skeleton width="100%" height={300} radius={16} />
            )}
          </AnimatedContent>
          <AnimatedContent className="run-card" delay={0.08}>
            <header>
              <CalendarClock className="i" aria-hidden="true" />
              <b>{scheduledRun.memo}</b>
            </header>
            <p className="run-terms">
              {money(scheduledRun.amount)} USDC weekly to Base, {scheduledRun.funding}, never more than {money(scheduledRun.maxTotal)} USDC in all
            </p>
            <ol className="run-list">
              <li className="paid">
                <span>{day(scheduledRun.dueOn)}</span>
                <Pill tone="done" icon={CircleCheck}>
                  Paid {money(scheduledRun.recipientGot)} USDC
                </Pill>
              </li>
              {scheduledRun.upcoming.map((due) => (
                <li key={due}>
                  <span>{day(due)}</span>
                  <span className="muted">Waits for your signature</span>
                </li>
              ))}
            </ol>
            <p className="proof-line">
              <TxLink tx={scheduledRun.burnTx} label="Burned" /> <TxLink tx={scheduledRun.mintTx} label="Minted" />
            </p>
            <p className="hint">A run you don't sign within three days is skipped, never paid late or twice.</p>
          </AnimatedContent>
        </div>
      </div>
    </section>
  );
}

function Figure({ label, value, decimals, unit, textured = false }: { label: string; value: number | null; decimals: number; unit?: string; textured?: boolean }): ReactNode {
  return (
    <SpotlightCard className={`live-card ${textured ? "textured" : ""}`}>
      <span className="live-label">{label}</span>
      <span className="live-value">
        {value === null ? <Skeleton width={120} height={34} radius={8} /> : <CountUp value={value} decimals={decimals} />}
        {unit && <small>{unit}</small>}
      </span>
    </SpotlightCard>
  );
}

/** Screen 10. The demo vault's figures, read from testnet while the page is open. */
export function LiveFromChain(): ReactNode {
  const position = usePosition(DEMO_VAULT);
  const activity = useActivity(DEMO_VAULT);
  const chains = useChains();
  const data = position.data;
  const settled = activity.data ? activity.data.filter(({ state }) => state === "RECONCILED").length : null;
  const live = chains.data ? chains.data.filter(({ income, payout }) => income || payout).length : null;
  const checked = data ? new Date(data.checkedAt).toISOString().slice(11, 19) : null;
  return (
    <section className="screen screen-live" aria-labelledby="live-claim">
      <div className="stack-grid wide">
        <div className="screen-copy">
          <Label icon={Radio}>Live from the chain</Label>
          <h2 id="live-claim">The demo vault, as the chain shows it now.</h2>
        </div>
        <div className="live-grid">
          <Figure label="Cash in the vault" value={data ? Number(data.cash) : null} decimals={2} unit="USDC" textured />
          <Figure label="Owed to Blend" value={data ? Number(data.debt) : null} decimals={2} unit="USDC" />
          <Figure label="Credit left" value={data ? Number(data.credit) : null} decimals={2} unit="USDC" />
          <Figure label="XLM pledged" value={data ? Number(data.collateral[0]?.amount ?? 0) : null} decimals={0} unit="XLM" />
          <Figure label="Payments settled" value={settled} decimals={0} />
          <Figure label="Chains live" value={live} decimals={0} />
        </div>
        <p className="live-sources">
          Read every 20 seconds while this page is open: the vault and its Blend pool from Stellar testnet, prices checked against Reflector and RedStone.{checked && ` Last read ${checked} UTC.`}
        </p>
      </div>
    </section>
  );
}

interface Brand {
  name: string;
  role: string;
  art: ReactNode;
}

const BRANDS: Brand[] = [
  { name: "Stellar", role: "Holds the vault, a Soroban contract", art: <Logo name="stellar" size={34} decorative /> },
  { name: "Circle CCTP", role: "Moves native USDC between chains", art: <Logo name="circle" size={34} decorative /> },
  { name: "Blend", role: "Lends USDC against the vault's XLM", art: <BrandWordmark name="blend" height={22} /> },
  { name: "Soroswap", role: "Sells XLM for USDC when you choose to", art: <BrandWordmark name="soroswap" height={24} /> },
  { name: "Reflector", role: "Checks the pool's price", art: <Logo name="reflector" size={34} decorative /> },
  { name: "RedStone", role: "Checks it a second way", art: <BrandWordmark name="redstone" height={16} /> },
  { name: "Base", role: "Income and payouts", art: <Logo name="base" size={30} decorative /> },
  { name: "Arbitrum", role: "Income and payouts", art: <span className="brand-name">Arbitrum</span> },
  { name: "Ethereum", role: "Payouts", art: <Logo name="ethereum" size={34} decorative /> },
];

/** Screen 11. What Veltrin runs on, as a fan of cards. */
export function BuiltOn(): ReactNode {
  const middle = (BRANDS.length - 1) / 2;
  return (
    <section className="screen screen-brands" aria-labelledby="brands-claim">
      <div className="stack-grid wide">
        <div className="screen-copy centered">
          <Label icon={Network}>Built on</Label>
          <h2 id="brands-claim">Each part is someone else's best work.</h2>
        </div>
        <AnimatedContent className="fan">
          <ul aria-label="What Veltrin is built on">
            {BRANDS.map((brand, index) => (
              <li key={brand.name} className="fan-card" style={{ "--o": index - middle } as CSSProperties}>
                <span className="fan-art">{brand.art}</span>
                <b>{brand.name}</b>
                <small>{brand.role}</small>
              </li>
            ))}
          </ul>
        </AnimatedContent>
        <p className="hint centered">Logos are each project's own, from its brand kit or site, and name what Veltrin uses. Arbitrum's kit asks for written permission, so it appears by name.</p>
      </div>
    </section>
  );
}

/** Screen 12. The call to action over the V watermark. The footer follows it on the same backdrop. */
export function Closing(): ReactNode {
  return (
    <section className="screen screen-close" aria-labelledby="close-claim">
      <span className="close-mark" aria-hidden="true">
        <Mark size={640} />
      </span>
      <div className="close-body">
        <h2 id="close-claim">Pay your next bill from what you hold.</h2>
        <p className="screen-line">The demo vault is funded on testnet. Watch it pay and get paid, or connect your wallet and open your own in one transaction.</p>
        <div className="hero-cta">
          <Link className="btn btn-signal btn-lg" to="/demo">
            Open the demo
          </Link>
          <Link className="btn btn-quiet btn-lg" to="/start">
            Start your vault
          </Link>
        </div>
      </div>
    </section>
  );
}
