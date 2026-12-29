import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { PriceCheck } from "../lib/api.ts";
import { creditPause } from "../lib/credit-pause.ts";

/** Says in plain words why new credit is paused and what reopens it, or nothing while the prices check out. */
export function CreditPauseNotice({ prices, className }: { prices: PriceCheck; className: string }): ReactNode {
  const pause = creditPause(prices);
  if (!pause) return null;
  return (
    <div className={`notice notice-warn ${className}`} role="status">
      <TriangleAlert className="i" aria-hidden="true" />
      <div>
        <b>New credit is paused.</b>
        <p>
          {pause.why} {pause.next}
        </p>
      </div>
    </div>
  );
}
