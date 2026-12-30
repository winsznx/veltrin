import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  Clock,
  Coins,
  ExternalLink,
  Eye,
  Landmark,
  LoaderCircle,
  RefreshCw,
  Repeat,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { getAddress, isAddress } from "viem";
import { api, ApiError, type Chain, type Plan, type PlanKind, type Position, type PriceCheck, type Quote } from "../../lib/api.ts";
import { paymentAsk } from "../../lib/asks.ts";
import { rememberTyped, typedFor } from "../../lib/typed-payment.ts";
import { compare, money, owed, saleTerms, short } from "../../lib/format.ts";
import { healthText } from "../../lib/health.ts";
import { useChains, usePosition, useQuote } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { Avatar } from "../../ui/avatar.tsx";
import { ChainTag, Logo, Usdc } from "../../ui/brand.tsx";
import { CopyButton, evmExplorer } from "../../ui/copy.tsx";
import { CreditPauseNotice } from "../../ui/credit-pause-notice.tsx";
import { ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import "../../styles/pay.css";

type Objective = "lowest_cost" | "keep_cash" | "no_debt" | "keep_holdings";

interface Draft {
  destination: string;
  recipient: string;
  amount: string;
  allowBorrow: boolean;
  objective: Objective;
  keepCash: string;
  minHealth: string;
}

const EMPTY: Draft = { destination: "base-sepolia", recipient: "", amount: "", allowBorrow: true, objective: "lowest_cost", keepCash: "0", minHealth: "1.25" };
const OBJECTIVES: { id: Objective; label: string }[] = [
  { id: "lowest_cost", label: "Lowest cost" },
  { id: "keep_cash", label: "Keep cash" },
  { id: "no_debt", label: "No new debt" },
  { id: "keep_holdings", label: "Keep what I hold" },
];
const AMOUNT = /^\d+(\.\d{1,6})?$/;
const STELLAR_AMOUNT = /^\d+(\.\d{1,7})?$/;

const SEVEN = 10n ** 7n;
function units(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * SEVEN + BigInt(fraction.padEnd(7, "0").slice(0, 7) || "0");
}
const decimal = (value: bigint): string => `${value / SEVEN}.${(value % SEVEN).toString().padStart(7, "0")}`;
const floorAt = (value: bigint, zero = 0n): bigint => (value < zero ? zero : value);

function readRecipient(input: string): { address: string | null; error: string | null } {
  const value = input.trim();
  if (value === "") return { address: null, error: "Enter the recipient's address." };
  if (!isAddress(value, { strict: false })) return { address: null, error: "That isn't an EVM address. It starts with 0x and has 40 more characters." };
  const mixed = /[a-f]/.test(value.slice(2)) && /[A-F]/.test(value.slice(2));
  if (mixed && !isAddress(value)) return { address: null, error: "The capital letters don't match this address's checksum. Copy it again in full." };
  return { address: getAddress(value), error: null };
}

function readAmount(value: string): string | null {
  if (value.trim() === "") return "Enter how much the recipient gets.";
  if (!AMOUNT.test(value.trim())) return "Use a number with at most 6 decimals, like 60 or 12.50.";
  if (compare(value.trim(), "0") <= 0) return "The amount has to be above zero.";
  if (compare(value.trim(), "1000000") > 0) return "One payment can be at most 1,000,000 USDC.";
  return null;
}

function maxGap(prices: PriceCheck): number {
  return prices.assets.flatMap(({ feeds }) => feeds.map(({ gapBps }) => Math.abs(gapBps ?? 0))).reduce((max, gap) => Math.max(max, gap), 0);
}

function PricePill({ prices }: { prices: PriceCheck }): ReactNode {
  if (!prices.ok) return <Pill tone="warn">Prices need a look</Pill>;
  return <Pill tone="done" icon={ShieldCheck}>{`Prices agree within ${(maxGap(prices) / 100).toFixed(2)}%`}</Pill>;
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "Base, Ethereum, Arbitrum or Polygon PoS Amoy", from the chains a payout has been proven on. */
export function chainList(chains: Chain[]): string {
  const names = chains.map(({ name }) => name.replace(/ Sepolia$/, ""));
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** Quote request: who, how much, and how the vault may fund it. */
function Compose({ draft, setDraft, onQuote }: { draft: Draft; setDraft: (next: Draft) => void; onQuote: (quote: Quote) => void }): ReactNode {
  const { vault } = useSession();
  const position = usePosition(vault);
  const payouts = useChains().data?.filter(({ payout }) => payout) ?? [];
  const destination = payouts.find(({ key }) => key === draft.destination) ?? payouts[0];
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({ recipient: false, amount: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState(false);

  const recipient = readRecipient(draft.recipient);
  const amountError = readAmount(draft.amount);
  const keepCashError = STELLAR_AMOUNT.test(draft.keepCash.trim()) ? null : "Use a number like 0 or 10.";
  const minHealthError = !STELLAR_AMOUNT.test(draft.minHealth.trim()) ? "Use a number like 1.25." : compare(draft.minHealth.trim(), "1.00001") <= 0 ? "The floor has to be above the pool's own 1.00001." : null;
  const showRecipient = (submitted || touched.recipient) && recipient.error;
  const showAmount = (submitted || touched.amount) && amountError;
  const overLimit = position.data && !amountError && compare(draft.amount.trim(), position.data.payUpTo) > 0;
  const change = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!vault || !recipient.address || amountError || keepCashError || minHealthError) {
      if (keepCashError || minHealthError) setOptions(true);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const typed = { recipient: recipient.address, amount: draft.amount.trim(), destination: destination?.key ?? draft.destination };
      const quote = await api.post<Quote>("/quotes", {
        vault,
        ...typed,
        allowBorrow: draft.allowBorrow,
        objective: draft.objective,
        minHealth: draft.minHealth.trim(),
        keepCash: draft.keepCash.trim(),
      });
      rememberTyped(quote.id, typed);
      onQuote(quote);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="pay">
      <section className="page-head">
        <div>
          <h1>Pay anyone in USDC{payouts.length > 0 ? ` on ${chainList(payouts)}` : ""}.</h1>
          <p>From cash, from selling some of what you hold, or from credit against it. You see what each costs and what stays held before you sign, and nothing moves until you do.</p>
        </div>
        <div className="actions">
          <Link className="btn btn-quiet" to="/app/pay/scheduled">
            <CalendarClock className="i" aria-hidden="true" />
            Scheduled payments
          </Link>
        </div>
      </section>
      <div className="two-col">
        <form className="form pay-form" onSubmit={(event) => void submit(event)} noValidate>
          {payouts.length > 1 && (
            <fieldset className="field">
              <legend>Arrives on</legend>
              <div className="segmented" role="radiogroup" aria-label="Chain the payment arrives on">
                {payouts.map((chain) => (
                  <button
                    key={chain.key}
                    type="button"
                    role="radio"
                    aria-checked={chain.key === destination?.key}
                    className="segment"
                    onClick={() => change({ destination: chain.key })}
                  >
                    <ChainTag chain={chain.key} label={chain.name} />
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <div className="field">
            <label htmlFor="recipient">
              Recipient
              <small>{destination && <ChainTag chain={destination.key} label={destination.name} />} USDC</small>
            </label>
            <input
              id="recipient"
              className="input input-address"
              placeholder="0x…"
              autoComplete="off"
              spellCheck={false}
              value={draft.recipient}
              aria-invalid={showRecipient ? true : undefined}
              aria-describedby="recipient-note"
              onChange={(event) => change({ recipient: event.target.value })}
              onBlur={() => setTouched({ ...touched, recipient: true })}
            />
            <div id="recipient-note">
              {recipient.address ? (
                <div className="to-chip">
                  <Avatar address={recipient.address} size={28} />
                  <span>
                    <b>{short(recipient.address)}</b>
                    <small>{recipient.address}</small>
                  </span>
                  <Pill tone="done">Valid address</Pill>
                </div>
              ) : showRecipient ? (
                <InlineError>{recipient.error}</InlineError>
              ) : (
                <p className="hint">Paste a wallet or exchange address on {destination?.name ?? "the chain"}. Veltrin checks it before quoting.</p>
              )}
            </div>
          </div>

          <div className="field">
            <label htmlFor="amount">
              Recipient gets
              {position.data && <small>You can pay up to {money(position.data.payUpTo)} today, fee included</small>}
            </label>
            <div className="input-wrap">
              <input
                id="amount"
                className="input input-amount"
                inputMode="decimal"
                placeholder="0.00"
                autoComplete="off"
                value={draft.amount}
                aria-invalid={showAmount ? true : undefined}
                aria-describedby="amount-note"
                onChange={(event) => change({ amount: event.target.value.replace(",", ".") })}
                onBlur={() => setTouched({ ...touched, amount: true })}
              />
              <span className="unit">
                <Logo name="usdc" size={18} decorative />
                USDC
              </span>
            </div>
            <div id="amount-note">
              {showAmount ? (
                <InlineError>{amountError}</InlineError>
              ) : overLimit ? (
                <p className="hint hint-warn">
                  <TriangleAlert className="i" aria-hidden="true" />
                  That's more than the vault can pay today. The quote will say what stops it.
                </p>
              ) : (
                <p className="hint">The exact amount that lands on {destination?.name ?? "the chain"}. Circle's fee is added on top.</p>
              )}
            </div>
          </div>

          <div className={`options ${options ? "is-open" : ""}`}>
            <button type="button" className="options-toggle" aria-expanded={options} aria-controls="funding-options" onClick={() => setOptions(!options)}>
              <SlidersHorizontal className="i" aria-hidden="true" />
              <span>
                Funding options
                <small>
                  {draft.allowBorrow ? "Credit allowed" : "Cash only"}, {OBJECTIVES.find(({ id }) => id === draft.objective)?.label.toLowerCase()}, floor {draft.minHealth}
                </small>
              </span>
              <ChevronDown className="i chev" aria-hidden="true" />
            </button>
            {options && (
              <div id="funding-options" className="options-body">
                <div className="option-row">
                  <div>
                    <b id="borrow-label">Pay from credit when cash runs short</b>
                    <small>Borrows USDC against your collateral in the Blend pool.</small>
                  </div>
                  <button type="button" role="switch" className="switch" aria-checked={draft.allowBorrow} aria-labelledby="borrow-label" onClick={() => change({ allowBorrow: !draft.allowBorrow })} />
                </div>
                <div className="field">
                  <span className="label" id="objective-label">
                    Prefer
                  </span>
                  <div className="segmented" role="radiogroup" aria-labelledby="objective-label">
                    {OBJECTIVES.map(({ id, label }) => (
                      <button key={id} type="button" role="radio" aria-checked={draft.objective === id} onClick={() => change({ objective: id })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="option-pair">
                  <div className="field">
                    <label htmlFor="keep-cash">
                      Keep back in cash
                      <small>USDC</small>
                    </label>
                    <input id="keep-cash" className="input" inputMode="decimal" value={draft.keepCash} aria-invalid={keepCashError ? true : undefined} onChange={(event) => change({ keepCash: event.target.value })} />
                    {keepCashError && <InlineError>{keepCashError}</InlineError>}
                  </div>
                  <div className="field">
                    <label htmlFor="min-health">
                      Health floor
                      <small>Never below</small>
                    </label>
                    <input id="min-health" className="input" inputMode="decimal" value={draft.minHealth} aria-invalid={minHealthError ? true : undefined} onChange={(event) => change({ minHealth: event.target.value })} />
                    {minHealthError && <InlineError>{minHealthError}</InlineError>}
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && <InlineError>{error}</InlineError>}
          <div className="form-actions">
            <button type="submit" className="btn btn-signal btn-lg" disabled={pending || !vault}>
              {pending ? <LoaderCircle className="i spin" aria-hidden="true" /> : null}
              {pending ? "Getting a quote" : "Review payment"}
            </button>
          </div>
        </form>
        <aside className="aside-card pay-can">
          <h2>What the vault can pay</h2>
          {position.isError ? (
            <InlineError>{position.error.message}</InlineError>
          ) : !position.data ? (
            <Loading label="Reading your vault">
              <Skeleton width="60%" height={36} />
              <Skeleton width="100%" height={110} style={{ marginTop: 14 }} />
            </Loading>
          ) : (
            <CanPay position={position.data} />
          )}
        </aside>
      </div>
    </div>
  );
}

function CanPay({ position }: { position: Position }): ReactNode {
  return (
    <>
      <p className="pay-can-figure">
        {money(position.payUpTo)}
        <Usdc />
      </p>
      <dl className="kv">
        <div>
          <dt>
            <Wallet className="i" aria-hidden="true" />
            Available cash
          </dt>
          <dd>{money(position.cash)}</dd>
        </div>
        <div>
          <dt>
            <Landmark className="i" aria-hidden="true" />
            Available credit
          </dt>
          <dd>{position.creditBlockers.length > 0 ? "Paused" : money(position.credit)}</dd>
        </div>
        <div>
          <dt>
            <TrendingUp className="i" aria-hidden="true" />
            Health now
          </dt>
          <dd>{healthText(position, "No debt")}</dd>
        </div>
      </dl>
      <p className="hint">Credit counts the health floor of {money(position.minHealth)}. Circle's fee for the payment comes out of this total.{position.creditLimitedBy === "pool" && ` The Blend pool has ${money(position.poolFree)} left to lend, and that's what limits your credit now.`}</p>
    </>
  );
}

const PLAN: Record<PlanKind, { title: string; icon: typeof Wallet }> = {
  cash_and_credit: { title: "Cash first, then credit", icon: Coins },
  credit: { title: "Borrow against what you hold", icon: Landmark },
  cash: { title: "All from cash", icon: Wallet },
  sell: { title: "Sell some of what you hold", icon: ArrowLeftRight },
  sell_and_credit: { title: "Sell half, borrow half", icon: Repeat },
};

const sevenDecimals = (value: string): string => money(trimZeros(value));

function planDetail(plan: Plan): string {
  if (!plan.feasible) {
    const reason = plan.reasons[0] ?? "it can't be used now";
    return reason.charAt(0).toUpperCase() + reason.slice(1);
  }
  const held = plan.sold ? `, keeps ${sevenDecimals(plan.collateralAfter)} ${plan.sold.symbol}` : "";
  if (plan.kind === "cash") return `${money(plan.cashUsed)} from cash, no new debt`;
  if (plan.kind === "credit") return `Keeps your ${money(plan.cashAfter)} cash and everything you hold, adds ${owed(plan.borrowed)} of debt`;
  if (plan.kind === "sell" && plan.sold) return `Sells ${sevenDecimals(plan.sold.amount)} ${plan.sold.symbol} for about ${money(plan.sold.expected)}, ${saleTerms(plan.saleCost, "fees and price impact")}${held}`;
  if (plan.kind === "sell_and_credit" && plan.sold)
    return `Sells ${sevenDecimals(plan.sold.amount)} ${plan.sold.symbol} and borrows ${owed(plan.borrowed)}, ${saleTerms(plan.saleCost, "sale fees")}, plus interest on the loan${held}`;
  return `${money(plan.cashUsed)} from cash, ${owed(plan.borrowed)} from credit`;
}

export function PlanChoice({ plan, checked, recommended, locked, onPick }: { plan: Plan; checked: boolean; recommended: boolean; locked: boolean; onPick: () => void }): ReactNode {
  const { title, icon: Icon } = PLAN[plan.kind];
  const disabled = !plan.feasible || locked;
  return (
    <button type="button" role="radio" className="choice" aria-checked={checked} aria-disabled={disabled ? true : undefined} onClick={() => !disabled && onPick()}>
      <span className="radio" aria-hidden="true" />
      <span>
        <span className="choice-title">
          <Icon className="i" aria-hidden="true" />
          {title}
          {recommended && plan.feasible && <Pill tone="done">Recommended</Pill>}
          {!plan.feasible && <Pill tone="warn">Can't be used</Pill>}
        </span>
        <small>{planDetail(plan)}</small>
      </span>
      <span className="choice-figs">
        <span>
          Debt <b>{owed(plan.debtAfter)}</b>
        </span>
        <br />
        <span>
          Health <b>{healthText({ health: plan.healthAfter, debt: plan.debtAfter }, "no debt")}</b>
        </span>
      </span>
    </button>
  );
}

export function CreditGauge({ plan, position }: { plan: Plan; position: Position | undefined }): ReactNode {
  const debt = units(plan.debtBefore);
  const borrow = units(plan.borrowed);
  const left = position ? floorAt(units(position.credit) - borrow) : null;
  const columns = [debt, borrow, left ?? 0n].map((value) => `${Math.max(Number(value) / 1e7, 0.001)}fr`).join(" ");
  const times = plan.healthAfter && position ? Number(plan.healthAfter) / Number(position.minHealth) : null;
  return (
    <div className="gauge">
      <div className="gauge-top">
        <b>Credit used by this payment</b>
        <span>
          {plan.healthBefore && plan.healthAfter
            ? `Health ${money(plan.healthBefore)} to ${money(plan.healthAfter)}${times ? `, still ${times.toFixed(1)} times your floor` : ""}`
            : plan.healthAfter
              ? `Health after ${money(plan.healthAfter)}`
              : healthText({ health: plan.healthAfter, debt: plan.debtAfter }, "No debt before or after")}
        </span>
      </div>
      <div
        className="bar"
        style={{ gridTemplateColumns: columns }}
        role="img"
        aria-label={`Debt now ${owed(plan.debtBefore)}, this payment borrows ${owed(plan.borrowed)}${left !== null ? `, credit left ${money(decimal(left))}` : ""} USDC`}
      >
        <span />
        <span />
        <span />
      </div>
      <div className="bar-key">
        <div>
          <b>{owed(plan.debtBefore)}</b>Debt now
        </div>
        <div>
          <b>+{owed(plan.borrowed)}</b>This payment
        </div>
        <div>
          <b>{left !== null ? money(decimal(left)) : "…"}</b>Credit left
        </div>
      </div>
    </div>
  );
}

/** A passkey's prompt can't show the payment, so it signs only for a quote whose payment was typed in this tab. */
function unknownQuote(): never {
  throw new Error("This quote was made somewhere else, so this page can't check it's the payment you want. Tap Change payment, check the details and get a new quote.");
}

type PayStep = "idle" | "preparing" | "signing" | "sending";
const PAY_STEP: Record<PayStep, string> = { idle: "", preparing: "Checking it against the vault", signing: "Waiting for you to sign", sending: "Sending to Stellar" };

/** The plan as built for signing: a transaction for a Stellar account, or a passkey account's auth entries. */
type BuiltPayment = { plan: PlanKind; transaction: string } | { plan: PlanKind; auth: string[] };

function Review({ id, onEdit, onRequote }: { id: string; onEdit: (quote: Quote | undefined) => void; onRequote: (quote: Quote) => void }): ReactNode {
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
  const timing = data.measuredDeliverySeconds;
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

          {(expired || stranded) && (
            <div className="notice notice-warn review-notice" role="status">
              <Clock className="i" aria-hidden="true" />
              <div>
                <b>{expired ? "This quote expired." : "This quote can't be signed again."}</b>
                <p>{expired ? "Prices and the vault may have moved since. A new quote takes a second." : "Its transaction was built in an earlier attempt that didn't finish. Get a new quote to pay."}</p>
                <div className="actions">
                  <button type="button" className="btn btn-signal btn-sm" onClick={() => void requote()} disabled={requoting}>
                    {requoting ? <LoaderCircle className="i spin" aria-hidden="true" /> : <RefreshCw className="i" aria-hidden="true" />}
                    Get a new quote
                  </button>
                </div>
              </div>
            </div>
          )}

          {!feasible && (
            <div className="notice notice-warn review-notice">
              <TriangleAlert className="i" aria-hidden="true" />
              <div>
                <b>The vault can't pay this right now.</b>
                <p>{[...new Set(data.plans.flatMap(({ reasons }) => reasons))].join(". ")}.</p>
              </div>
            </div>
          )}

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
          <button type="button" className="btn btn-signal btn-lg btn-block sign-btn" onClick={() => void pay()} disabled={busy || blocked !== null} aria-describedby="sign-note">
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

const trimZeros = (value: string): string => (value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value);

export function PayNew(): ReactNode {
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const quoteId = params.get("quote");

  if (quoteId)
    return (
      <Review
        id={quoteId}
        onEdit={(quote) => {
          if (quote && draft.recipient === "") {
            setDraft({
              destination: quote.destinationChain,
              recipient: quote.recipient,
              amount: trimZeros(quote.recipientGetsAtLeast),
              allowBorrow: quote.constraints.allowBorrow,
              objective: OBJECTIVES.find(({ id }) => id === quote.constraints.objective)?.id ?? "lowest_cost",
              keepCash: trimZeros(quote.constraints.keepCash),
              minHealth: trimZeros(quote.constraints.minHealth),
            });
          }
          setParams({});
        }}
        onRequote={(quote) => setParams({ quote: quote.id }, { replace: true })}
      />
    );
  return <Compose draft={draft} setDraft={setDraft} onQuote={(quote) => setParams({ quote: quote.id })} />;
}
