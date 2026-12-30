import { CalendarClock, ChevronDown, Landmark, LoaderCircle, SlidersHorizontal, TrendingUp, TriangleAlert, Wallet } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { api, type Chain, type Position, type Quote } from "../../lib/api.ts";
import { compare, money, short } from "../../lib/format.ts";
import { healthText } from "../../lib/health.ts";
import { useChains, usePosition } from "../../lib/queries.ts";
import { useSession } from "../../lib/session.tsx";
import { rememberTyped } from "../../lib/typed-payment.ts";
import { Avatar } from "../../ui/avatar.tsx";
import { ChainTag, Logo, Usdc } from "../../ui/brand.tsx";
import { InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { chainList, OBJECTIVES, readAmount, readRecipient, STELLAR_AMOUNT, type Draft } from "./pay-draft.ts";

type Change = (patch: Partial<Draft>) => void;

function ArrivesOn({ payouts, destination, change }: { payouts: Chain[]; destination: Chain | undefined; change: Change }): ReactNode {
  return (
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
  );
}

interface RecipientFieldProps {
  value: string;
  recipient: ReturnType<typeof readRecipient>;
  showError: boolean;
  destination: Chain | undefined;
  change: Change;
  onLeave: () => void;
}

function RecipientField({ value, recipient, showError, destination, change, onLeave }: RecipientFieldProps): ReactNode {
  return (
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
        value={value}
        aria-invalid={showError ? true : undefined}
        aria-describedby="recipient-note"
        onChange={(event) => change({ recipient: event.target.value })}
        onBlur={onLeave}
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
        ) : showError ? (
          <InlineError>{recipient.error}</InlineError>
        ) : (
          <p className="hint">Paste a wallet or exchange address on {destination?.name ?? "the chain"}. Veltrin checks it before quoting.</p>
        )}
      </div>
    </div>
  );
}

interface AmountFieldProps {
  value: string;
  payUpTo: string | null;
  error: string | null;
  overLimit: boolean;
  destination: Chain | undefined;
  change: Change;
  onLeave: () => void;
}

function AmountField({ value, payUpTo, error, overLimit, destination, change, onLeave }: AmountFieldProps): ReactNode {
  return (
    <div className="field">
      <label htmlFor="amount">
        Recipient gets
        {payUpTo !== null && <small>You can pay up to {money(payUpTo)} today, fee included</small>}
      </label>
      <div className="input-wrap">
        <input
          id="amount"
          className="input input-amount"
          inputMode="decimal"
          placeholder="0.00"
          autoComplete="off"
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby="amount-note"
          onChange={(event) => change({ amount: event.target.value.replace(",", ".") })}
          onBlur={onLeave}
        />
        <span className="unit">
          <Logo name="usdc" size={18} decorative />
          USDC
        </span>
      </div>
      <div id="amount-note">
        {error ? (
          <InlineError>{error}</InlineError>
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
  );
}

interface FundingOptionsProps {
  draft: Draft;
  open: boolean;
  setOpen: (open: boolean) => void;
  keepCashError: string | null;
  minHealthError: string | null;
  change: Change;
}

function FundingOptions({ draft, open, setOpen, keepCashError, minHealthError, change }: FundingOptionsProps): ReactNode {
  return (
    <div className={`options ${open ? "is-open" : ""}`}>
      <button type="button" className="options-toggle" aria-expanded={open} aria-controls="funding-options" onClick={() => setOpen(!open)}>
        <SlidersHorizontal className="i" aria-hidden="true" />
        <span>
          Funding options
          <small>
            {draft.allowBorrow ? "Credit allowed" : "Cash only"}, {OBJECTIVES.find(({ id }) => id === draft.objective)?.label.toLowerCase()}, floor {draft.minHealth}
          </small>
        </span>
        <ChevronDown className="i chev" aria-hidden="true" />
      </button>
      {open && (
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

/** Quote request: who, how much, and how the vault may fund it. */
export function Compose({ draft, setDraft, onQuote }: { draft: Draft; setDraft: (next: Draft) => void; onQuote: (quote: Quote) => void }): ReactNode {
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
          {payouts.length > 1 && <ArrivesOn payouts={payouts} destination={destination} change={change} />}
          <RecipientField value={draft.recipient} recipient={recipient} showError={Boolean(showRecipient)} destination={destination} change={change} onLeave={() => setTouched({ ...touched, recipient: true })} />

          <AmountField value={draft.amount} payUpTo={position.data?.payUpTo ?? null} error={showAmount ? amountError : null} overLimit={Boolean(overLimit)} destination={destination} change={change} onLeave={() => setTouched({ ...touched, amount: true })} />

          <FundingOptions draft={draft} open={options} setOpen={setOptions} keepCashError={keepCashError} minHealthError={minHealthError} change={change} />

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
