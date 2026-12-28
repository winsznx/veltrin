import { Pause, Play } from "lucide-react";
import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react";
import { ReceiptView } from "../../ui/receipt-view.tsx";
import { useReducedMotion } from "../../lib/reduced-motion.ts";
import { measured, receipts } from "./content.ts";
import { MoreLink, SectionHead, Specimen, useHydrated } from "./parts.tsx";

const ADVANCE_MS = 10_000;

export function Measured(): ReactNode {
  return (
    <section id={measured.id} className="lp-section" aria-labelledby={`${measured.id}-title`}>
      <SectionHead id={`${measured.id}-title`} label={measured.label} title={measured.title} sub={measured.sub} />
      <dl className="lp-stats">
        {measured.stats.map((stat) => (
          <div key={stat.label}>
            <dt>{stat.label}</dt>
            <dd>
              <b>{stat.value}</b>
              <span>{stat.body}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="lp-footnote">{measured.footnote}</p>
    </section>
  );
}

/**
 * One recorded payment per chain, a tab each. The tabs advance every ten seconds until the visitor
 * pauses them, picks a tab, hovers or focuses inside, or asks for reduced motion.
 */
export function Receipts(): ReactNode {
  const hydrated = useHydrated();
  const reduced = useReducedMotion();
  const [active, setActive] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [holding, setHolding] = useState(false);
  const running = hydrated && !reduced && !stopped && !holding;
  const count = receipts.tabs.length;

  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setActive((index) => (index + 1) % count), ADVANCE_MS);
    return () => clearTimeout(timer);
  }, [running, active, count]);

  const pick = (index: number): void => {
    setActive(index);
    setStopped(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (active + step + count) % count;
    pick(next);
    document.getElementById(`receipt-tab-${receipts.tabs[next]?.key ?? ""}`)?.focus();
  };

  return (
    <section
      id={receipts.id}
      className="lp-section lp-band lp-receipts"
      aria-labelledby={`${receipts.id}-title`}
      onMouseEnter={() => setHolding(true)}
      onMouseLeave={() => setHolding(false)}
      onFocus={() => setHolding(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHolding(false);
      }}
    >
      <SectionHead id={`${receipts.id}-title`} label={receipts.label} title={receipts.title} />
      <div className="lp-tabs-row">
        <div className="lp-tabs" role="tablist" aria-label="Chains" onKeyDown={onKeyDown}>
          {receipts.tabs.map((tab, index) => (
            <button
              key={tab.key}
              id={`receipt-tab-${tab.key}`}
              type="button"
              role="tab"
              aria-selected={index === active}
              aria-controls={`receipt-panel-${tab.key}`}
              tabIndex={index === active ? 0 : -1}
              onClick={() => pick(index)}
            >
              {tab.tab}
            </button>
          ))}
          <span className="lp-tabs-indicator" aria-hidden="true" style={{ width: `${100 / count}%`, transform: `translateX(${active * 100}%)` }} />
        </div>
        {hydrated && !reduced && (
          <button type="button" className="icon-btn lp-tabs-pause" onClick={() => setStopped(!stopped)} aria-label={stopped ? "Play the receipts" : "Pause the receipts"}>
            {stopped ? <Play className="i" aria-hidden="true" /> : <Pause className="i" aria-hidden="true" />}
          </button>
        )}
      </div>
      {receipts.tabs.map((tab, index) => (
        <div key={tab.key} id={`receipt-panel-${tab.key}`} role="tabpanel" aria-labelledby={`receipt-tab-${tab.key}`} className="lp-receipt" hidden={index !== active}>
          <Specimen caption={`The receipt the app keeps for this payment, with both chains' hashes.`} className="lp-receipt-visual">
            {hydrated ? <ReceiptView receipt={tab.receipt} /> : <div className="lp-receipt-wait" />}
          </Specimen>
          <div className="lp-receipt-text">
            <p className="lp-record">{tab.record}</p>
            <p className="lp-attribution">{tab.attribution}</p>
            {tab.link.external ? <MoreLink href={tab.link.href}>{tab.link.label}</MoreLink> : <MoreLink to={tab.link.href}>{tab.link.label}</MoreLink>}
          </div>
        </div>
      ))}
    </section>
  );
}
