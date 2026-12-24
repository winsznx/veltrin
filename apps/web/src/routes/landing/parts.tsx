import { ArrowRight } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router";

const noSubscription = (): (() => void) => () => undefined;

/** False in the prerendered HTML and during hydration, true once the page runs in a browser. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/** A text link with the arrow that nudges 4 px on hover. */
export function MoreLink({ to, href, children }: { to?: string; href?: string; children: ReactNode }): ReactNode {
  const body = (
    <>
      {children}
      <span className="lp-arrow" aria-hidden="true">
        <ArrowRight className="i" />
      </span>
    </>
  );
  if (href) {
    return (
      <a className="lp-more" href={href} target="_blank" rel="noreferrer">
        {body}
      </a>
    );
  }
  return (
    <Link className="lp-more" to={to ?? "/"}>
      {body}
    </Link>
  );
}

export function SectionHead({ id, label, title, sub }: { id: string; label: string; title: string; sub?: string }): ReactNode {
  return (
    <header className="lp-head">
      <p className="lp-label">{label}</p>
      <h2 id={id} className="lp-h2">
        {title}
      </h2>
      {sub && <p className="lp-sub">{sub}</p>}
    </header>
  );
}

/**
 * A product component shown as a picture of the product: it can't be focused or clicked, screen readers
 * skip it, and the visible caption says what it shows.
 */
export function Specimen({ caption, className = "", children }: { caption: string; className?: string; children: ReactNode }): ReactNode {
  return (
    <figure className={`lp-specimen ${className}`}>
      <div className="lp-specimen-body app-root" inert aria-hidden="true">
        {children}
      </div>
      <figcaption className="lp-caption">{caption}</figcaption>
    </figure>
  );
}
