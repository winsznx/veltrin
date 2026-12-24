import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import "../../styles/info.css";
import { short } from "../../lib/format.ts";
import type { RecordedTx } from "../../lib/evidence.ts";

export interface Chapter {
  id: string;
  title: string;
}

/** The frame every info page shares: one head, then the chapters with a contents list beside them. */
export function InfoPage({ label, title, line, chapters, children }: { label: string; title: string; line: string; chapters?: Chapter[]; children: ReactNode }): ReactNode {
  return (
    <div className="info">
      <header className="public-head">
        <p className="label">{label}</p>
        <h1>{title}</h1>
        <p>{line}</p>
      </header>
      <div className={chapters ? "info-body has-toc" : "info-body"}>
        {chapters && (
          <nav className="info-toc" aria-label="On this page">
            <p>On this page</p>
            <ol>
              {chapters.map(({ id, title: text }) => (
                <li key={id}>
                  <a href={`#${id}`}>{text}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="info-chapters">{children}</div>
      </div>
    </div>
  );
}

export function InfoChapter({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactNode {
  return (
    <section className="info-chapter" id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      <div className="prose">{children}</div>
    </section>
  );
}

export function Explorer({ href, children }: { href: string; children: ReactNode }): ReactNode {
  return (
    <a className="info-ext" href={href} target="_blank" rel="noreferrer">
      {children}
      <ExternalLink className="i" aria-hidden="true" />
    </a>
  );
}

export function TxProof({ tx }: { tx: RecordedTx }): ReactNode {
  return (
    <Explorer href={tx.url}>
      <code>{short(tx.hash, 6, 4)}</code>
      <span className="sr-only"> on {tx.chain}</span>
    </Explorer>
  );
}

export const stellarContract = (id: string): string => `https://stellar.expert/explorer/testnet/contract/${id}`;
