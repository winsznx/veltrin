import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Clock, ExternalLink, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router";
import { api, ApiError, type PlanKind, type Quote } from "../../lib/api.ts";
import { paymentAsk } from "../../lib/asks.ts";
import { money, short } from "../../lib/format.ts";
import { useChains, usePosition, useQuote } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { rememberTyped, typedFor } from "../../lib/typed-payment.ts";
import { Avatar } from "../../ui/avatar.tsx";
import { ChainTag } from "../../ui/brand.tsx";
import { CopyButton, evmExplorer } from "../../ui/copy.tsx";
import { CreditPauseNotice } from "../../ui/credit-pause-notice.tsx";
import { ErrorState, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { CreditGauge, PLAN, PlanChoice } from "./pay-plans.tsx";
import { PricePill } from "./pay-price-pill.tsx";
import { PaySummary } from "./pay-summary.tsx";

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** A passkey's prompt can't show the payment, so it signs only for a quote whose payment was typed in this tab. */
function unknownQuote(): never {
  throw new Error("This quote was made somewhere else, so this page can't check it's the payment you want. Tap Change payment, check the details and get a new quote.");
}

type PayStep = "idle" | "preparing" | "signing" | "sending";
const PAY_STEP: Record<PayStep, string> = { idle: "", preparing: "Checking it against the vault", signing: "Waiting for you to sign", sending: "Sending to Stellar" };

/** The plan as built for signing: a transaction for a Stellar account, or a passkey account's auth entries. */
type BuiltPayment = { plan: PlanKind; transaction: string } | { plan: PlanKind; auth: string[] };

function StaleQuote({ expired, requoting, onRequote }: { expired: boolean; requoting: boolean; onRequote: () => void }): ReactNode {
  return (
  <div className="notice notice-warn review-notice" role="status">
    <Clock className="i" aria-hidden="true" />
    <div>
      <b>{expired ? "This quote expired." : "This quote can't be signed again."}</b>
      <p>{expired ? "Prices and the vault may have moved since. A new quote takes a second." : "Its transaction was built in an earlier attempt that didn't finish. Get a new quote to pay."}</p>
      <div className="actions">
        <button type="button" className="btn btn-signal btn-sm" onClick={() => onRequote()} disabled={requoting}>
          {requoting ? <LoaderCircle className="i spin" aria-hidden="true" /> : <RefreshCw className="i" aria-hidden="true" />}
          Get a new quote
        </button>
      </div>
    </div>
  </div>
  );
}

function RecipientBlock({ data, explorer }: { data: Quote; explorer: string }): ReactNode {
  return (
  <div className="block">
    <h2>Recipient</h2>
    <div className="recipient">
      <Avatar address={data.recipient} size={44} />
      <div>
        <code>{data.recipient}</code>
        <small>
          <ChainTag chain={data.destinationChain} label={data.destination} />
          <Pill tone="done">Valid address</Pill>
        </small>
      </div>
      <div className="tools">
        <CopyButton value={data.recipient} label="Copy address" />
        <a className="icon-btn" href={evmExplorer(explorer, "address", data.recipient)} target="_blank" rel="noreferrer" aria-label={`Open on ${data.destination}'s explorer`}>
          <ExternalLink className="i" aria-hidden="true" />
        </a>
      </div>
    </div>
  </div>
  );
}

function ReviewSkeleton(): ReactNode {
  return (
    <Loading label="Getting the quote">
      <div className="pay review">
        <div className="two-col">
          <section>
            <Skeleton width="80%" height={44} style={{ marginTop: 36 }} />
            <Skeleton width="40%" height={22} style={{ marginTop: 12 }} />
            <Skeleton width="100%" height={74} radius={14} style={{ marginTop: 34 }} />
            <Skeleton width="100%" height={120} radius={14} style={{ marginTop: 26 }} />
            <Skeleton width="100%" height={210} radius={14} style={{ marginTop: 26 }} />
          </section>
          <Skeleton width="100%" height={520} radius={18} />
        </div>
      </div>
    </Loading>
  );
}

export function Review({ id, onEdit, onRequote }: { id: string; onEdit: (quote: Quote | undefined) => void; onRequote: (quote: Quote) => void }): ReactNode {
  const { viewer, vault, canSign, sign, signAuth } = useSession();
  const byPasskey = viewer.kind === "owner" && viewer.passkey !== null;
  const quote = useQuote(id);
  const position = usePosition(vault);
  const now = useNow();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [picked, setPicked] = useState<PlanKind | null>(null);
  const [prepared, setPrepared] = useState<BuiltPayment | null>(null);
  const [step, setStep] = useState<PayStep>("idle");
  const [error, setError] = useState<string | null>(null);
  const [requoting, setRequoting] = useState(false);
  const chains = useChains();

  if (quote.isError) {
    if (quote.error instanceof ApiError && quote.error.status === 404)
      return (
        <div className="pay">
          <ErrorState title="This quote isn't here any more" error={quote.error} retry={() => onEdit(undefined)} />
        </div>
      );
    return <ErrorState title="The quote didn't load" error={quote.error} retry={() => void quote.refetch()} />;
  }
  if (!quote.data) return <ReviewSkeleton />;

  const data = quote.data;
  const typed = typedFor(id);
  if (data.transfer) return <Navigate to={`/app/pay/${data.transfer}`} replace />;

  const kind = prepared?.plan ?? data.chosenPlan ?? picked ?? data.recommended ?? data.plans.find(({ feasible }) => feasible)?.kind ?? data.plans[0]?.kind;
  const plan = data.plans.find((candidate) => candidate.kind === kind);
  const left = Math.max(0, Date.parse(data.validUntil) - now);
  const expired = left === 0;
  const stranded = data.chosenPlan !== null && prepared === null;
  const feasible = data.plans.some(({ feasible: ok }) => ok);
  const busy = step !== "idle";
  const countdown = `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}`;
  const explorer = chains.data?.find(({ key }) => key === data.destinationChain)?.explorer ?? "https://sepolia.basescan.org";

  const requote = async () => {
    setRequoting(true);
    setError(null);
    try {
      const fresh = await api.post<Quote>("/quotes", {
        ...(data.run ? { schedule: data.run.schedule } : {}),
        vault: data.vault,
        ...(typed ?? { destination: data.destinationChain, recipient: data.recipient, amount: data.recipientGetsAtLeast }),
        allowBorrow: data.constraints.allowBorrow,
        objective: data.constraints.objective,
        minHealth: data.constraints.minHealth,
        keepCash: data.constraints.keepCash,
        ...(data.constraints.maxDebt ? { maxDebt: data.constraints.maxDebt } : {}),
      });
      if (typed) rememberTyped(fresh.id, typed);
      setPicked(null);
      setPrepared(null);
      onRequote(fresh);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRequoting(false);
    }
  };

  const pay = async () => {
    if (!plan) return;
    setError(null);
    try {
      const ask = byPasskey ? paymentAsk(data.vault, typed ?? unknownQuote(), data, plan) : null;
      let built = prepared?.plan === plan.kind ? prepared : null;
      if (!built) {
        setStep("preparing");
        const answer = await api.post<{ transaction: string | null; auth?: string[] }>(`/quotes/${data.id}/transaction`, { plan: plan.kind });
        if (answer.transaction === null && !answer.auth) throw new Error("The server built nothing to sign. Ask for a new quote.");
        built = answer.transaction === null ? { plan: plan.kind, auth: answer.auth ?? [] } : { plan: plan.kind, transaction: answer.transaction };
        setPrepared(built);
      }
      setStep("signing");
      const label = `Pay ${money(data.recipientGetsAtLeast)} USDC to ${short(data.recipient)}`;
      const body = "auth" in built ? { quote: data.id, auth: await signAuth(built.auth, label, [ask ?? unknownQuote()]) } : { quote: data.id, transaction: await sign(built.transaction) };
      setStep("sending");
      const sent = await api.post<{ transfer: string }>("/payments", body);
      await client.invalidateQueries({ queryKey: ["vault"] });
      navigate(`/app/pay/${sent.transfer}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setStep("idle");
    }
  };

  const signLabel = busy ? PAY_STEP[step] : `Sign and pay ${money(data.recipientGetsAtLeast)} USDC`;
  const blocked = !canSign ? "The demo vault is watch-only. Connect your own wallet to pay." : expired ? "This quote has expired." : stranded ? "This quote was fixed to a plan in an earlier attempt." : !plan?.feasible ? "This plan can't be used." : null;

  return (
    <div className="pay review">
      <button type="button" className="back-link" onClick={() => onEdit(data)}>
        <ChevronLeft className="i" aria-hidden="true" />
        Change payment
      </button>
      <div className="two-col">
        <section>
          <h1 className="review-title">
            {money(data.recipientGetsAtLeast)} USDC to <span className="nw">{short(data.recipient)}</span> on {data.destination}.
          </h1>
          {data.run && (
            <p className="review-run">
              <Clock className="i" aria-hidden="true" />
              Scheduled run due {data.run.dueOn}: {data.run.memo}
            </p>
          )}
          <p className="review-lede">
            {plan ? PLAN[plan.kind].title : "No way to pay this now"}. <PricePill prices={data.prices} />
          </p>
          <CreditPauseNotice prices={data.prices} className="review-notice" />

          {(expired || stranded) && <StaleQuote expired={expired} requoting={requoting} onRequote={() => void requote()} />}

          {!feasible && (
            <div className="notice notice-warn review-notice">
              <TriangleAlert className="i" aria-hidden="true" />
              <div>
                <b>The vault can't pay this right now.</b>
                <p>{[...new Set(data.plans.flatMap(({ reasons }) => reasons))].join(". ")}.</p>
              </div>
            </div>
          )}

          <RecipientBlock data={data} explorer={explorer} />

          {plan && (
            <div className="block">
              <CreditGauge plan={plan} position={position.data} />
            </div>
          )}

          <div className="block">
            <h2 id="plans-label">Pay with</h2>
            <div className="plans" role="radiogroup" aria-labelledby="plans-label">
              {data.plans.map((candidate) => (
                <PlanChoice key={candidate.kind} plan={candidate} checked={candidate.kind === kind} recommended={candidate.kind === data.recommended} locked={busy || prepared !== null || data.chosenPlan !== null} onPick={() => setPicked(candidate.kind)} />
              ))}
            </div>
          </div>
        </section>

        <PaySummary data={data} plan={plan} canSign={canSign} blocked={blocked} expired={expired} busy={busy} countdown={countdown} signLabel={signLabel} error={error} onPay={() => void pay()} />
      </div>
    </div>
  );
}
