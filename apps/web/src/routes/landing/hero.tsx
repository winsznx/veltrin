import { ArrowDownLeft, TrendingDown, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { demo, roundTrip } from "../../lib/evidence.ts";
import { clock, money, short } from "../../lib/format.ts";
import { Avatar } from "../../ui/avatar.tsx";
import { ChainTag, Logo, StellarTag } from "../../ui/brand.tsx";
import { Split } from "../../ui/receipt-view.tsx";
import { TransferPill } from "../../ui/status.tsx";
import { hero } from "./content.ts";

const { out, income } = roundTrip;
const largest = Number(demo.afterCredit.debt);
const chainOf = (receipt: typeof out): { key: string; name: string } => receipt.chain ?? { key: "base-sepolia", name: "Base Sepolia" };

function DebtStep({ figure, from, debt, falls, note }: { figure: string; from: string; debt: string; falls: boolean; note: string }): ReactNode {
  const Trend = falls ? TrendingDown : TrendingUp;
  return (
    <li className={`lp-loop-step lp-debt${falls ? " is-down" : ""}`}>
      <span className="lp-loop-node" aria-hidden="true" />
      <div className="lp-debt-top">
        <span className="lp-debt-name">{falls ? hero.loop.steps.debtDown : hero.loop.steps.debtUp}</span>
        <b className="lp-debt-figure">
          {figure}
          <small>USDC</small>
        </b>
      </div>
      <span className="lp-debt-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${Number(debt) / largest})` }} />
      </span>
      <div className="lp-debt-foot">
        <span className="lp-debt-move">
          <Trend className="i" aria-hidden="true" />
          {falls ? "Down" : "Up"} from {from}
        </span>
        <span>{note}</span>
      </div>
    </li>
  );
}

/** The demo vault's round trip on one card: a payment out, the debt it took, income in, the split, the debt after. */
function LoopCard(): ReactNode {
  const outChain = chainOf(out);
  const inChain = chainOf(income);
  return (
    <figure className="lp-loop">
      <figcaption className="lp-loop-head">
        <StellarTag label={hero.loop.title} />
        <span>{hero.loop.when}, times in UTC</span>
      </figcaption>
      <ol className="lp-loop-steps">
        <li className="lp-loop-step">
          <span className="lp-loop-node" aria-hidden="true" />
          <div className="lp-tx">
            <Avatar address={out.recipient} size={36} />
            <span className="lp-tx-who">
              <b>
                {hero.loop.steps.paid} to {short(out.recipient)}
              </b>
              <span className="lp-tx-meta">
                <ChainTag chain={outChain.key} label={outChain.name} />
                {out.timeline[0] ? clock(out.timeline[0].at, "UTC") : null}
              </span>
            </span>
            <span className="lp-tx-amt">
              <b>
                −{money(out.delivered ?? "0")}
                <span className="sr-only"> USDC</span>
              </b>
              <TransferPill state={out.state} direction={out.direction} />
            </span>
          </div>
        </li>
        <DebtStep figure={hero.loop.debtAfterPayment} from={hero.loop.debtBefore} debt={demo.afterCredit.debt} falls={false} note={hero.loop.paidNote} />
        <li className="lp-loop-step">
          <span className="lp-loop-node" aria-hidden="true" />
          <div className="lp-tx">
            <span className="lp-tx-in" aria-hidden="true">
              <ArrowDownLeft className="i" />
            </span>
            <span className="lp-tx-who">
              <b>{hero.loop.steps.got}</b>
              <span className="lp-tx-meta">
                <ChainTag chain={inChain.key} label={inChain.name} />
                {income.timeline[0] ? clock(income.timeline[0].at, "UTC") : null}
              </span>
            </span>
            <span className="lp-tx-amt">
              <b className="is-in">
                +{money(income.delivered ?? "0")}
                <span className="sr-only"> USDC</span>
              </b>
              <TransferPill state={income.state} direction={income.direction} />
            </span>
          </div>
        </li>
        {income.allocation && (
          <li className="lp-loop-step lp-loop-split">
            <span className="lp-loop-node" aria-hidden="true" />
            <div className="rcpt">
              <Split allocation={income.allocation} />
            </div>
          </li>
        )}
        <DebtStep figure={hero.loop.debtAfterIncome} from={hero.loop.debtAfterPayment} debt={demo.afterIncome.debt} falls note={hero.loop.repaidNote} />
      </ol>
    </figure>
  );
}

export function Hero(): ReactNode {
  return (
    <section className="lp-hero" aria-labelledby="hero-claim">
      <div className="lp-hero-copy">
        <p className="lp-label">
          <Logo name="stellar" size={16} decorative />
          {hero.label}
        </p>
        <h1 id="hero-claim" className="lp-display">
          <span className="lp-line">{hero.headline.first}</span> <span className="lp-line">{hero.headline.second}</span>
        </h1>
        <p className="lp-hero-sub">{hero.sub}</p>
        <div className="lp-hero-actions">
          <Link className="btn btn-signal btn-lg" to={hero.primary.to}>
            {hero.primary.label}
          </Link>
          <p className="lp-hero-note">{hero.primary.note}</p>
          <Link className="btn btn-quiet btn-lg" to={hero.secondary.to}>
            {hero.secondary.label}
          </Link>
        </div>
        <p className="lp-hero-more">
          <Link to={hero.wallet.to}>{hero.wallet.label}</Link>
          <span>
            {hero.signIn.lead} <Link to={hero.signIn.to}>{hero.signIn.label}</Link>
          </span>
        </p>
      </div>
      <div className="lp-stage">
        <LoopCard />
      </div>
    </section>
  );
}
