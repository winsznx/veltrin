import { ArrowRight, Ban } from "lucide-react";
import type { ReactNode } from "react";
import { fileUrl } from "../../lib/api.ts";
import { arbitrumIncome, demoRule, quotedPayment, recordedInvoice, roundTrip, scheduledPayment } from "../../lib/evidence.ts";
import { day, money, short } from "../../lib/format.ts";
import { ChainTag, StellarTag } from "../../ui/brand.tsx";
import { TxLink } from "../../ui/copy.tsx";
import { SplitCard } from "../../ui/invoice-parts.tsx";
import { InvoicePill, Pill } from "../../ui/status.tsx";
import { PlanChoice } from "../app/pay-plans.tsx";
import { ScheduleCard } from "../app/pay-scheduled.tsx";
import { fund, getPaid, repay, schedules, survives } from "./content.ts";
import { MoreLink, Specimen } from "./parts.tsx";

const noop = (): void => undefined;

interface StepCopy {
  id: string;
  step: number;
  label: string;
  title: string;
  body: string;
}

/** One step of the loop: the claim on one side, the product doing it on the other. */
function Step({ copy, flip = false, link, children }: { copy: StepCopy; flip?: boolean; link: ReactNode; children: ReactNode }): ReactNode {
  return (
    <section id={copy.id} className={`lp-section lp-step${flip ? " is-flipped" : ""}`} aria-labelledby={`${copy.id}-title`}>
      <div className="lp-step-visual">{children}</div>
      <div className="lp-step-text">
        <p className="lp-label">
          <span className="lp-step-number">{copy.step}</span>{" "}
          {copy.label}
        </p>
        <h2 id={`${copy.id}-title`} className="lp-h3">
          {copy.title}
        </h2>
        <p className="lp-body">{copy.body}</p>
        {link}
      </div>
    </section>
  );
}

/** A recorded transfer under a visual: what arrived, and both hashes as links. */
function Outcome({ text, burn, mint }: { text: string; burn: { chain: string; hash: string; url: string }; mint: { chain: string; hash: string; url: string } }): ReactNode {
  return (
    <div className="lp-outcome card">
      <span className="lp-outcome-text">
        <Pill tone="done">Paid</Pill>
        {text}
      </span>
      <span className="lp-outcome-hashes">
        <span>
          Burn <TxLink tx={burn} />
        </span>
        <span>
          Mint <TxLink tx={mint} />
        </span>
      </span>
    </div>
  );
}

export function Fund(): ReactNode {
  const shown = fund.shown.flatMap((kind) => quotedPayment.plans.filter((plan) => plan.kind === kind));
  return (
    <Step copy={fund} link={<MoreLink to={fund.link.to}>{fund.link.label}</MoreLink>}>
      <div className="lp-panel">
        <Specimen caption={fund.caption}>
          <div className="card lp-quote">
            <p className="lp-quote-head">{fund.head}</p>
            <div className="plans">
              {shown.map((plan) => (
                <PlanChoice key={plan.kind} plan={plan} checked={plan.kind === quotedPayment.chosen} recommended={false} locked={false} onPick={noop} />
              ))}
            </div>
          </div>
        </Specimen>
        <Outcome text={fund.outcome} burn={quotedPayment.burn} mint={quotedPayment.mint} />
      </div>
    </Step>
  );
}

export function GetPaid(): ReactNode {
  const { invoice } = recordedInvoice;
  const income = arbitrumIncome.receipt;
  return (
    <Step copy={getPaid} flip link={<MoreLink href={fileUrl(getPaid.link.path)}>{getPaid.link.label}</MoreLink>}>
      <div className="lp-panel">
        <div className="card lp-inv">
          <div className="lp-inv-head">
            <div>
              <b>{invoice.title}</b>
              <small>{getPaid.invoiceMade}</small>
            </div>
            <InvoicePill status={invoice.status} />
          </div>
          <p className="lp-inv-amount">
            {money(invoice.amount)}
            <small>USDC</small>
          </p>
          <dl className="kv">
            <div>
              <dt>Pays into</dt>
              <dd>
                <StellarTag label={short(invoice.collection)} />
              </dd>
            </div>
            <div>
              <dt>Paid from</dt>
              <dd className="lp-inv-chains">
                <ChainTag chain="base-sepolia" label="Base Sepolia" />
                <ChainTag chain="arbitrum-sepolia" label="Arbitrum Sepolia" />
                <ChainTag chain="ethereum-sepolia" label="Ethereum Sepolia" />
                <ChainTag chain="polygon-amoy" label="Polygon PoS Amoy" />
              </dd>
            </div>
            <div>
              <dt>Due</dt>
              <dd>{invoice.dueOn ? day(invoice.dueOn) : "No due date"}</dd>
            </div>
          </dl>
        </div>
        <div className="card lp-landed">
          <p className="lp-landed-head">
            <span className="lp-route-mini">
              <ChainTag chain={income.chain?.key ?? "arbitrum-sepolia"} label={income.chain?.name ?? "Arbitrum Sepolia"} />
              <ArrowRight className="i" aria-hidden="true" />
              <StellarTag />
            </span>
            {getPaid.landedHead}
          </p>
          <dl className="kv">
            <div>
              <dt>Sent</dt>
              <dd>{getPaid.landed.sent}</dd>
            </div>
            <div>
              <dt>Circle fee</dt>
              <dd>{getPaid.landed.fee}</dd>
            </div>
            <div className="lp-total">
              <dt>Arrived</dt>
              <dd>{getPaid.landed.arrived}</dd>
            </div>
          </dl>
          <p className="lp-landed-foot">{getPaid.landed.timing}</p>
          <span className="lp-outcome-hashes">
            <span>
              Burn <TxLink tx={income.transactions.burn} />
            </span>
            {income.transactions.mint && (
              <span>
                Mint <TxLink tx={income.transactions.mint} />
              </span>
            )}
          </span>
        </div>
      </div>
    </Step>
  );
}

export function Repay(): ReactNode {
  const { income } = roundTrip;
  return (
    <Step copy={repay} link={<MoreLink href={repay.link.href}>{repay.link.label}</MoreLink>}>
      <div className="lp-panel lp-repay">
        <Specimen caption={`The demo vault's rule: ${demoRule.repayBps / 100}% repays debt, ${demoRule.reserveBps / 100}% goes to the reserve, the rest to the owner.`}>
          <SplitCard rule={demoRule} paused={false} />
        </Specimen>
        <div className="card lp-fall">
          <p className="lp-fall-head">{repay.landed}</p>
          <div className="lp-fall-figure">
            <span>Debt</span>
            <b>
              {repay.debtFrom}
              <ArrowRight className="i" aria-hidden="true" />
              <em>{repay.debtTo}</em>
              <small>USDC</small>
            </b>
          </div>
          <dl className="kv">
            <div>
              <dt>Repaid by the rule</dt>
              <dd>{repay.repaid} USDC</dd>
            </div>
            <div>
              <dt>Health</dt>
              <dd>
                {repay.healthFrom} to {repay.healthTo}
              </dd>
            </div>
            <div>
              <dt>Reserve</dt>
              <dd>
                {repay.reserveFrom} to {repay.reserveTo} USDC
              </dd>
            </div>
          </dl>
          <span className="lp-outcome-hashes">
            <span>
              Burn <TxLink tx={income.transactions.burn} />
            </span>
            {income.transactions.mint && (
              <span>
                Mint <TxLink tx={income.transactions.mint} />
              </span>
            )}
            {income.transactions.allocation && (
              <span>
                Split <TxLink tx={income.transactions.allocation} />
              </span>
            )}
          </span>
        </div>
      </div>
    </Step>
  );
}

export function Schedules(): ReactNode {
  return (
    <Step copy={schedules} flip link={<MoreLink href={schedules.link.href}>{schedules.link.label}</MoreLink>}>
      <div className="lp-panel">
        <Specimen caption={schedules.caption}>
          <ScheduleCard schedule={scheduledPayment.schedule} canSign={false} />
        </Specimen>
        <Outcome text={schedules.outcome} burn={scheduledPayment.burn} mint={scheduledPayment.mint} />
        <ul className="lp-refusals card">
          {schedules.refusals.map((refusal) => (
            <li key={refusal}>
              <span>{refusal}</span>
              <Pill tone="warn" icon={Ban}>
                Refused
              </Pill>
            </li>
          ))}
        </ul>
      </div>
    </Step>
  );
}

export function SurvivesFailure(): ReactNode {
  return (
    <section id={survives.id} className="lp-section lp-failure" aria-labelledby={`${survives.id}-title`}>
      <div className="lp-failure-text">
        <p className="lp-label">
          <span className="lp-step-number">{survives.step}</span>{" "}
          {survives.label}
        </p>
        <h2 id={`${survives.id}-title`} className="lp-h3">
          {survives.title}
        </h2>
        <p className="lp-body">{survives.body}</p>
      </div>
      <div className="lp-crash card">
        <table>
          <thead>
            <tr>
              <th scope="col">Run</th>
              <th scope="col">Left</th>
              <th scope="col">Arrived</th>
              <th scope="col">Result</th>
              <th scope="col">Took</th>
              <th scope="col">Proof</th>
            </tr>
          </thead>
          <tbody>
            {survives.rows.map((row) => (
              <tr key={row.what} className={row.onMobile ? undefined : "lp-desktop-only"}>
                <th scope="row">{row.what}</th>
                <td data-label="Left">{row.left}</td>
                <td data-label="Arrived">{row.arrived}</td>
                <td data-label="Result" className="lp-crash-result">
                  <Pill tone="done">{row.outcome}</Pill>
                </td>
                <td data-label="Took">{row.took}</td>
                <td data-label="Proof" className="lp-crash-proof">
                  {row.burn ? <TxLink tx={row.burn} /> : "Never on chain"}
                  {row.landed && <TxLink tx={row.landed} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="lp-footnote">{survives.footnote}</p>
      <div className="lp-failure-links">
        <MoreLink to={survives.link.to}>{survives.link.label}</MoreLink>
      </div>
    </section>
  );
}
