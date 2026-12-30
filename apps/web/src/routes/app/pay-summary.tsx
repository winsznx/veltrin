import { Clock, Eye, Landmark, LoaderCircle, TrendingUp, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import type { Plan, Quote } from "../../lib/api.ts";
import { money, owed } from "../../lib/format.ts";
import { Logo } from "../../ui/brand.tsx";
import { InlineError } from "../../ui/states.tsx";
import { PricePill } from "./pay-price-pill.tsx";

interface PaySummaryProps {
  data: Quote;
  plan: Plan | undefined;
  canSign: boolean;
  /** Why the payment can't be signed now, or null when it can. */
  blocked: string | null;
  expired: boolean;
  busy: boolean;
  countdown: string;
  signLabel: string;
  error: string | null;
  onPay: () => void;
}

/** What the payment costs and does, with the button that signs it. */
export function PaySummary({ data, plan, canSign, blocked, expired, busy, countdown, signLabel, error, onPay }: PaySummaryProps): ReactNode {
  const timing = data.measuredDeliverySeconds;
  return (
    <aside className="aside-card summary">
      <div className="gets">
        <span>Recipient gets</span>
        <b>
          <Logo name="usdc" size={26} decorative />
          {money(data.recipientGetsAtLeast)}
          <small>USDC</small>
        </b>
      </div>
      <dl className="kv summary-rows">
        <div>
          <dt>
            <Wallet className="i" aria-hidden="true" />
            From cash
          </dt>
          <dd>{plan ? money(plan.cashUsed, 4) : "…"}</dd>
        </div>
        <div>
          <dt>
            <Landmark className="i" aria-hidden="true" />
            From credit
          </dt>
          <dd>{plan ? owed(plan.borrowed, 4) : "…"}</dd>
        </div>
        <div>
          <dt>
            <Logo name="circle" size={16} decorative />
            Circle fee, at most
          </dt>
          <dd>{owed(data.maxFee, 4)}</dd>
        </div>
        <div className="total">
          <dt>Leaves the vault</dt>
          <dd>{owed(data.burn, 4)}</dd>
        </div>
      </dl>
      <dl className="kv summary-rows">
        <div>
          <dt>
            <Clock className="i" aria-hidden="true" />
            Arrives on {data.destination}
          </dt>
          <dd>
            {timing ? `${Math.floor(timing.fastestSeconds)} to ${Math.ceil(timing.slowestSeconds)} s` : "Not timed yet"}
          </dd>
        </div>
        <div>
          <dt>
            <TrendingUp className="i" aria-hidden="true" />
            Interest
          </dt>
          <dd>{plan ? `${owed(plan.estimatedDailyInterest, 5)} a day` : "…"}</dd>
        </div>
        <div>
          <dt>
            <Landmark className="i" aria-hidden="true" />
            Debt after
          </dt>
          <dd>{plan ? owed(plan.debtAfter) : "…"}</dd>
        </div>
      </dl>
      <p className="check">
        <PricePill prices={data.prices} />
        <span>
          {data.prices.assets.map(({ symbol, feeds }) => `${symbol} ${feeds.map(({ source, gapBps }) => `${source} ${((gapBps ?? 0) / 100).toFixed(2)}%`).join(", ")}`).join(". ")}.{timing && ` Timing measured over ${timing.runs} runs.`}
        </span>
      </p>
      {error && <InlineError>{error}</InlineError>}
      <button type="button" className="btn btn-signal btn-lg btn-block sign-btn" onClick={() => onPay()} disabled={busy || blocked !== null} aria-describedby="sign-note">
        {busy && <LoaderCircle className="i spin" aria-hidden="true" />}
        {signLabel}
      </button>
      <p className="fine" id="sign-note" aria-live="polite">
        {blocked && !canSign ? (
          <>
            <Eye className="i" aria-hidden="true" />
            <span>{blocked}</span>
          </>
        ) : expired ? (
          "Quote expired. Get a new one above."
        ) : (
          <>
            <Clock className="i" aria-hidden="true" />
            <span>
              Quote held for <span className="timer">{countdown}</span>. Nothing moves until you sign.
            </span>
          </>
        )}
      </p>
    </aside>
  );
}
