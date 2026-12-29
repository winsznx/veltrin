import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useStatus } from "../../lib/queries.ts";
import { Wordmark } from "../../ui/brand.tsx";
import { checkOurWork, closing, footer } from "./content.ts";
import { SectionHead } from "./parts.tsx";

export function Closing(): ReactNode {
  return (
    <section className="lp-section lp-dark lp-closing" aria-labelledby="closing-title">
      <h2 id="closing-title" className="lp-closing-title">
        {closing.title}
      </h2>
      <p className="lp-closing-sub">{closing.sub}</p>
      <div className="lp-closing-actions">
        <Link className="btn btn-signal btn-lg" to={closing.primary.to}>
          {closing.primary.label}
        </Link>
        <Link className="btn btn-quiet btn-lg" to={closing.secondary.to}>
          {closing.secondary.label}
        </Link>
      </div>
      <p className="lp-closing-more">
        <Link to={closing.wallet.to}>{closing.wallet.label}</Link>
        <span>
          {closing.signIn.lead} <Link to={closing.signIn.to}>{closing.signIn.label}</Link>
        </span>
      </p>
    </section>
  );
}

export function CheckOurWork(): ReactNode {
  return (
    <section id={checkOurWork.id} className="lp-section" aria-labelledby={`${checkOurWork.id}-title`}>
      <SectionHead id={`${checkOurWork.id}-title`} label={checkOurWork.label} title={checkOurWork.title} />
      <ul className="lp-reads">
        {checkOurWork.cards.map((card) => (
          <li key={card.title}>
            <Link to={card.to}>
              <h3>{card.title}</h3>
              <p>{card.body}</p>
              <span className="lp-read-to">
                {card.to}
                <span className="lp-arrow" aria-hidden="true">
                  <ArrowRight className="i" />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The API's own answer, read live: whether it's ready and how fresh its view of Stellar is. */
function StatusLine(): ReactNode {
  const status = useStatus();
  const ledger = status.data?.stellar.ledger;
  const age = status.data?.stellar.ledgerAgeSeconds;
  const text = status.data
    ? `${status.data.ready ? "API ready" : "API not ready"}${ledger === undefined ? "" : `, Stellar ledger ${ledger.toLocaleString("en-US")}${age === undefined ? "" : `, ${age} s old`}`}`
    : status.isError
      ? "The API didn't answer"
      : "Checking the API";
  return (
    <Link className="lp-status" to="/status" aria-live="polite">
      <span className={`lp-status-dot${status.data?.ready ? " is-ready" : ""}`} aria-hidden="true" />
      {text}
    </Link>
  );
}

export function LandingFooter(): ReactNode {
  return (
    <footer className="lp-footer lp-dark">
      <div className="lp-footer-grid">
        <div className="lp-footer-brand">
          <Wordmark size={26} />
          <p>
            {footer.nameCard.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </p>
        </div>
        {footer.groups.map((group) => (
          <nav key={group.title} aria-label={group.title}>
            <h2>{group.title}</h2>
            <ul>
              {group.links.map((link) => (
                <li key={link.label}>
                  {"href" in link ? (
                    <a href={link.href} target="_blank" rel="noreferrer">
                      {link.label}
                    </a>
                  ) : (
                    <Link to={link.to}>{link.label}</Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <StatusLine />
      <div className="lp-legal">
        {footer.legal.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </footer>
  );
}
