import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { chainPayouts, demo, demoRule, quotedPayment, recordedInvoice, roundTrip } from "../../lib/evidence.ts";
import { day, money } from "../../lib/format.ts";
import { ChainTag, StellarTag } from "../../ui/brand.tsx";
import { TxLink } from "../../ui/copy.tsx";
import { InvoiceProgress, SplitCard } from "../../ui/invoice-parts.tsx";
import { InvoicePill, TransferPill } from "../../ui/status.tsx";
import { PlanChoice } from "../app/pay-new.tsx";
import { whatItDoes } from "./content.ts";
import { SectionHead } from "./parts.tsx";

const noop = (): void => undefined;

/** A card whose title links down to the section that goes deeper. The product fragment in it is a picture. */
function Card({ title, body, to, wide = false, children }: { title: string; body: string; to: string; wide?: boolean; children: ReactNode }): ReactNode {
  return (
    <li className={`lp-card${wide ? " is-wide" : ""}`}>
      <div className="lp-card-text">
        <h3>
          <a href={to}>{title}</a>
        </h3>
        <p>{body}</p>
      </div>
      <div className="lp-card-visual app-root" inert aria-hidden="true">
        {children}
      </div>
    </li>
  );
}

/** The last recorded payout to each chain the vault pays, with the mint that delivered it. */
const lastPayouts = [
  { receipt: roundTrip.out, at: roundTrip.out.timeline.at(-1)?.at ?? demo.recordedAt },
  { receipt: chainPayouts.arbitrum.receipt, at: chainPayouts.arbitrum.recordedAt },
  { receipt: chainPayouts.ethereum.receipt, at: chainPayouts.ethereum.recordedAt },
].flatMap(({ receipt, at }) => (receipt.chain ? [{ chain: receipt.chain, delivered: receipt.delivered ?? "0", mint: receipt.transactions.mint, at }] : []));

export function WhatItDoes(): ReactNode {
  const { cards } = whatItDoes;
  const credit = quotedPayment.plans.find(({ kind }) => kind === "credit");
  const chosen = quotedPayment.plans.find(({ kind }) => kind === quotedPayment.chosen);
  const { invoice } = recordedInvoice;
  const { out } = roundTrip;
  return (
    <section id={whatItDoes.id} className="lp-section" aria-labelledby="what-it-does">
      <SectionHead id="what-it-does" label={whatItDoes.label} title={whatItDoes.title} sub={whatItDoes.sub} />
      <ul className="lp-cards">
        <Card {...cards.pay} wide>
          <div className="lp-route card">
            <StellarTag label="Your vault" />
            <ul>
              {lastPayouts.map(({ chain, delivered, mint, at }) => (
                <li key={chain.key}>
                  <ChainTag chain={chain.key} label={chain.name} />
                  {mint && <TxLink tx={mint} chars={4} />}
                  <span className="lp-route-paid">
                    Last paid <b>{money(delivered)} USDC</b> on <time dateTime={at}>{day(at)}</time>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
        <Card {...cards.fund} wide>
          <div className="plans">
            {credit && <PlanChoice plan={credit} checked={false} recommended={false} locked={false} onPick={noop} />}
            {chosen && <PlanChoice plan={chosen} checked recommended={false} locked={false} onPick={noop} />}
          </div>
        </Card>
        <Card {...cards.getPaid}>
          <div className="card lp-invoice">
            <div className="lp-invoice-head">
              <span>
                <FileText className="i" aria-hidden="true" />
                {invoice.title}
              </span>
              <InvoicePill status={invoice.status} />
            </div>
            <InvoiceProgress invoice={invoice} />
          </div>
        </Card>
        <Card {...cards.repay}>
          <SplitCard rule={demoRule} paused={false} />
        </Card>
        <Card {...cards.check}>
          <div className="card lp-proof">
            <TransferPill state={out.state} direction={out.direction} />
            <dl className="kv">
              <div>
                <dt>Burn on Stellar</dt>
                <dd>
                  <TxLink tx={out.transactions.burn} />
                </dd>
              </div>
              {out.transactions.mint && (
                <div>
                  <dt>Mint on {out.chain?.name ?? "Base Sepolia"}</dt>
                  <dd>
                    <TxLink tx={out.transactions.mint} />
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </Card>
      </ul>
    </section>
  );
}
