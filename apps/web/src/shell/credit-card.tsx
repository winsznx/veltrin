import type { ReactNode } from "react";
import { Link } from "react-router";
import { usePosition, useRepayRule } from "../lib/queries.ts";
import { useSession } from "../lib/session.tsx";
import { useTimeZone } from "../lib/time-zone.tsx";
import { Skeleton } from "../ui/states.tsx";
import { creditLine } from "./credit-line.ts";

function CardSkeleton(): ReactNode {
  return (
    <div className="credit-card" aria-hidden="true">
      <Skeleton width={84} height={13} />
      <Skeleton width={120} height={26} />
      <Skeleton width="100%" height={6} radius={3} />
      <Skeleton width="90%" height={12} />
      <Skeleton width="60%" height={12} />
    </div>
  );
}

/** The rail's live card: what the vault has borrowed against its limit, and what repays it next. */
export function CreditCard(): ReactNode {
  const { vault, lookup } = useSession();
  const position = usePosition(vault);
  const automatic = useRepayRule(vault);
  const zone = useTimeZone();
  if (vault === null) return lookup.pending ? <CardSkeleton /> : null;
  if (position.isError && !position.data) {
    return (
      <Link to="/app/credit" className="credit-card">
        <span className="credit-card-head">Credit line</span>
        <span className="credit-card-next">Can't read the vault right now. It tries again on its own.</span>
      </Link>
    );
  }
  if (!position.data || automatic.isPending) return <CardSkeleton />;
  const line = creditLine(position.data, automatic.data?.rule ?? null, Date.now(), zone);
  return (
    <Link to="/app/credit" className="credit-card">
      <span className="credit-card-head">
        <span>Credit line</span>
        <span className="credit-card-limit">Limit {line.limit}</span>
      </span>
      <span className="credit-card-figure">
        <b>{line.borrowed}</b> USDC borrowed
      </span>
      <span className="credit-bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${line.used})` }} />
      </span>
      <span className="credit-card-next">{line.next}</span>
    </Link>
  );
}
