import { CircleCheck, ExternalLink, Eye, LoaderCircle, Pause, Play, RotateCcw } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { STEP_LABEL, useSignedAction, type SignedAction } from "../../lib/actions.ts";
import { api, type Position, type Prepared, type Rule } from "../../lib/api.ts";
import { askOf, type VaultRequest } from "../../lib/asks.ts";
import { money, owed, short } from "../../lib/format.ts";
import { usePosition } from "../../lib/queries.ts";
import { splitOf } from "../../lib/split.ts";
import { useSession } from "../../lib/session.tsx";
import { stellarExpert } from "../../ui/copy.tsx";
import { Pill } from "../../ui/status.tsx";
import { ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { AccountRulesSection } from "./repay-cap.tsx";
import { BASIS_POINTS, check, draftOf, headline, NO_RULE, percentText, toUnits, usdc, type Draft } from "./rule-draft.ts";
import "../../styles/activity.css";
import "../../styles/pay.css";

const SAMPLE = "10";
const WATCH_ONLY = "The demo vault is watch-only. Connect your own wallet to change the rule.";

function SplitBar({ rule }: { rule: Rule }): ReactNode {
  const rest = BASIS_POINTS - rule.repayBps - rule.reserveBps;
  const parts = [rule.repayBps, rule.reserveBps, rest];
  return (
    <div className="split-bar rule-bar" style={{ gridTemplateColumns: parts.map((bps) => `${Math.max(bps, 1)}fr`).join(" ") }} aria-hidden="true">
      {parts.map((bps, index) => (
        <span key={index} className={`tone-${index + 1}`} style={bps === 0 ? { opacity: 0 } : undefined} />
      ))}
    </div>
  );
}

function PercentField({ id, label, value, error, onChange, disabled, bps }: { id: string; label: string; value: string; error?: string; onChange: (value: string) => void; disabled: boolean; bps: number | null }): ReactNode {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="input-wrap">
        <input
          id={id}
          className="input"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-hint`}
        />
        <span className="unit">%</span>
      </div>
      {error ? (
        <p className="error-text" id={`${id}-hint`}>
          {error}
        </p>
      ) : (
        <p className="hint" id={`${id}-hint`}>
          {bps === null ? "\u00a0" : `${bps.toLocaleString("en-US")} basis points`}
        </p>
      )}
    </div>
  );
}

function Outcome({ action }: { action: SignedAction }): ReactNode {
  if (action.step === "failed" && action.error) return <InlineError>{action.error}</InlineError>;
  if (action.step !== "done" || !action.result) return null;
  const { confirmed, label, hash } = action.result;
  return (
    <div className={`notice ${confirmed ? "notice-done" : "notice-info"}`} role="status">
      <CircleCheck className="i" aria-hidden="true" />
      <div>
        <b>{confirmed ? `${label}: done.` : `${label}: sent, waiting for the ledger.`}</b>
        <p>
          <a className="link" href={stellarExpert("tx", hash)} target="_blank" rel="noreferrer">
            Transaction {short(hash, 6, 4)}
            <ExternalLink className="i" aria-hidden="true" />
          </a>
        </p>
      </div>
    </div>
  );
}

function WatchOnly(): ReactNode {
  return (
    <p className="fine rule-fine">
      <Eye className="i" aria-hidden="true" />
      {WATCH_ONLY}
    </p>
  );
}

function Preview({ rule, debt }: { rule: Rule | null; debt: string }): ReactNode {
  if (!rule) {
    return (
      <aside className="card aside-card rule-preview">
        <h2>What each payment does</h2>
        <p className="hint">Fix the rule to see how a payment would be split.</p>
      </aside>
    );
  }
  const debtUnits = toUnits(debt);
  const sample = splitOf(toUnits(SAMPLE), rule, debtUnits);
  const cap = toUnits(rule.maxRepay);
  const debtLimited = sample.share > 0n && debtUnits < sample.share && debtUnits <= cap;
  const capped = sample.share > cap && !debtLimited;
  return (
    <aside className="card aside-card rule-preview" aria-live="polite">
      <h2>What each payment does</h2>
      <p className="rule-sentence">
        Of each {money(SAMPLE)} USDC that lands: {usdc(sample.repaid)} repays debt, {usdc(sample.reserved)} goes to your reserve and {usdc(sample.released)} comes to you.
      </p>
      <div className="split-bar rule-bar" style={{ gridTemplateColumns: [sample.repaid, sample.reserved, sample.released].map((part) => `${part > 0n ? part.toString() : "0"}fr`).join(" ") }} aria-hidden="true">
        <span className="tone-1" />
        <span className="tone-2" />
        <span className="tone-3" />
      </div>
      <dl className="kv">
        <div>
          <dt>
            <i className="key-swatch tone-1" aria-hidden="true" />
            Repays debt
          </dt>
          <dd>{usdc(sample.repaid)}</dd>
        </div>
        <div>
          <dt>
            <i className="key-swatch tone-2" aria-hidden="true" />
            To your reserve
          </dt>
          <dd>{usdc(sample.reserved)}</dd>
        </div>
        <div>
          <dt>
            <i className="key-swatch tone-3" aria-hidden="true" />
            To your wallet
          </dt>
          <dd>{usdc(sample.released)}</dd>
        </div>
        <div className="total">
          <dt>Most one payment repays</dt>
          <dd>{money(rule.maxRepay)}</dd>
        </div>
        <div>
          <dt>Debt now</dt>
          <dd>{owed(debt)}</dd>
        </div>
      </dl>
      {rule.repayBps > 0 && debtUnits <= 0n ? (
        <p className="hint">You owe nothing right now, so the repay share comes to you.</p>
      ) : debtLimited ? (
        <p className="hint">You owe {owed(debt)} USDC, so only that repays. The rest comes to you.</p>
      ) : capped ? (
        <p className="hint">Repayment stops at {money(rule.maxRepay)} USDC per payment. The rest comes to you.</p>
      ) : rule.repayBps > 0 && cap === 0n ? (
        <p className="hint">With the most per payment at 0, income never repays debt.</p>
      ) : null}
    </aside>
  );
}

function PauseCard({ position, canSign }: { position: Position; canSign: boolean }): ReactNode {
  const action = useSignedAction();
  const busy = action.step === "preparing" || action.step === "signing" || action.step === "sending";
  const paused = position.paused;
  const toggle = (): void => {
    const request: VaultRequest = { action: "set_paused", paused: !paused };
    void action.run(() => api.post<Prepared>(`/vaults/${position.vault}/transactions`, request), [askOf(position.vault, request)]);
  };
  return (
    <section className="card aside-card rule-pause">
      <div className="rule-pause-head">
        <h2>{paused ? "Paused" : "Running"}</h2>
        {position.rule && <Pill tone={paused ? "warn" : "done"}>{paused ? "Not splitting" : "Splitting income"}</Pill>}
      </div>
      <p className="hint">
        {paused
          ? "Income waits at its invoice address. Resume and each payment is split by the rule above."
          : "Pause to stop splitting for a while. Payments still arrive and wait until you resume."}
      </p>
      <button type="button" className="btn btn-quiet btn-block" onClick={toggle} disabled={!canSign || busy || !position.rule}>
        {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : paused ? <Play className="i" aria-hidden="true" /> : <Pause className="i" aria-hidden="true" />}
        {busy ? STEP_LABEL[action.step] : paused ? "Resume the rule" : "Pause the rule"}
      </button>
      {!position.rule && <p className="hint">Save a rule first.</p>}
      <Outcome action={action} />
    </section>
  );
}

function RuleForm({ position, canSign, children }: { position: Position; canSign: boolean; children: ReactNode }): ReactNode {
  const saved = position.rule ?? NO_RULE;
  const [draft, setDraft] = useState<Draft | null>(null);
  const action = useSignedAction();
  const values = draft ?? draftOf(saved);
  const checked = check(values);
  const busy = action.step === "preparing" || action.step === "signing" || action.step === "sending";
  const valid = Object.keys(checked.errors).length === 0 && checked.repayBps !== null && checked.reserveBps !== null && checked.maxRepay !== null;
  const next: Rule | null = valid && checked.repayBps !== null && checked.reserveBps !== null && checked.maxRepay !== null ? { repayBps: checked.repayBps, reserveBps: checked.reserveBps, maxRepay: checked.maxRepay } : null;
  const changed = next === null || !position.rule || next.repayBps !== saved.repayBps || next.reserveBps !== saved.reserveBps || toUnits(next.maxRepay) !== toUnits(saved.maxRepay);
  const toYou = checked.repayBps !== null && checked.reserveBps !== null ? BASIS_POINTS - checked.repayBps - checked.reserveBps : null;

  const edit = (field: keyof Draft) => (value: string) => {
    if (action.step === "done" || action.step === "failed") action.reset();
    setDraft({ ...values, [field]: value });
  };

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!next || !canSign) return;
    const request: VaultRequest = { action: "set_rule", repayBps: next.repayBps, reserveBps: next.reserveBps, maxRepay: next.maxRepay };
    const relayed = await action.run(() => api.post<Prepared>(`/vaults/${position.vault}/transactions`, request), [askOf(position.vault, request)]);
    if (relayed) setDraft(null);
  };

  return (
    <div className="two-col rules-cols">
      <form className="card rule-form" onSubmit={(event) => void save(event)} noValidate>
        <div className="rule-form-head">
          <h2>Split each payment</h2>
          <p className="hint">
            {position.rule
              ? `On the vault now: ${percentText(saved.repayBps)}% repay, ${percentText(saved.reserveBps)}% reserve, up to ${money(saved.maxRepay)} USDC repaid per payment.`
              : "There's no rule on the vault yet. Saving one turns income splitting on."}
          </p>
        </div>
        <div className="rule-fields">
          <PercentField id="rule-repay" label="Repays debt" value={values.repay} error={checked.errors.repay} onChange={edit("repay")} disabled={busy} bps={checked.repayBps} />
          <PercentField id="rule-reserve" label="Goes to reserve" value={values.reserve} error={checked.errors.reserve} onChange={edit("reserve")} disabled={busy} bps={checked.reserveBps} />
          <div className="field">
            <span className="label">Comes to you</span>
            <output className="rule-rest" htmlFor="rule-repay rule-reserve">
              {toYou === null || toYou < 0 ? "\u00a0" : `${percentText(toYou)}%`}
            </output>
            <p className="hint">{toYou === null || toYou < 0 ? "\u00a0" : `${toYou.toLocaleString("en-US")} basis points`}</p>
          </div>
        </div>
        {checked.errors.total ? <InlineError>{checked.errors.total}</InlineError> : next && <SplitBar rule={next} />}
        {next && (
          <ul className="rule-key">
            <li>
              <i className="key-swatch tone-1" aria-hidden="true" />
              Debt
            </li>
            <li>
              <i className="key-swatch tone-2" aria-hidden="true" />
              Reserve
            </li>
            <li>
              <i className="key-swatch tone-3" aria-hidden="true" />
              You
            </li>
          </ul>
        )}
        <div className="field rule-cap">
          <label htmlFor="rule-max">Most one payment repays</label>
          <div className="input-wrap">
            <input
              id="rule-max"
              className="input"
              inputMode="decimal"
              autoComplete="off"
              value={values.maxRepay}
              onChange={(event) => edit("maxRepay")(event.target.value)}
              disabled={busy}
              aria-invalid={checked.errors.maxRepay ? true : undefined}
              aria-describedby="rule-max-hint"
            />
            <span className="unit">USDC</span>
          </div>
          {checked.errors.maxRepay ? (
            <p className="error-text" id="rule-max-hint">
              {checked.errors.maxRepay}
            </p>
          ) : (
            <p className="hint" id="rule-max-hint">
              Above this, the repay share of a payment comes to you instead. At 0, income never repays debt.
            </p>
          )}
        </div>
        <div className="form-actions rule-actions">
          <button type="submit" className="btn btn-signal btn-lg" disabled={!canSign || busy || !next || !changed}>
            {busy && <LoaderCircle className="i spin" aria-hidden="true" />}
            {busy ? STEP_LABEL[action.step] : position.rule ? "Save the rule" : "Set the rule"}
          </button>
          {draft !== null && !busy && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setDraft(null);
                action.reset();
              }}
            >
              <RotateCcw className="i" aria-hidden="true" />
              Undo changes
            </button>
          )}
        </div>
        {!canSign && <WatchOnly />}
        <Outcome action={action} />
      </form>
      <div className="stack">
        <Preview rule={next} debt={position.debt} />
        {children}
      </div>
    </div>
  );
}

function RulesSkeleton(): ReactNode {
  return (
    <Loading label="Reading your rule">
      <div className="page-head">
        <div>
          <Skeleton width="70%" height={34} />
          <Skeleton width="50%" height={16} style={{ marginTop: 12 }} />
        </div>
      </div>
      <div className="two-col rules-cols">
        <Skeleton width="100%" height={380} radius={16} />
        <Skeleton width="100%" height={220} radius={16} />
      </div>
    </Loading>
  );
}

export function Rules(): ReactNode {
  const { vault, canSign, viewer } = useSession();
  const position = usePosition(vault);
  if (position.isError) return <ErrorState title="Your rule didn't load" error={position.error} retry={() => void position.refetch()} />;
  if (!vault || !position.data) return <RulesSkeleton />;
  const p = position.data;
  const { title, lede } = headline(p);
  return (
    <div className="rules">
      <section className="page-head">
        <div>
          <h1>{title}</h1>
          <p>{lede}</p>
        </div>
      </section>
      <RuleForm position={p} canSign={canSign}>
        <PauseCard position={p} canSign={canSign} />
      </RuleForm>
      {viewer.kind === "owner" && viewer.passkey && <AccountRulesSection account={viewer.account} vault={vault} />}
    </div>
  );
}
