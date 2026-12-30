import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CalendarOff, CalendarPlus, LoaderCircle, PenLine } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { getAddress, isAddress } from "viem";
import { api, type Quote, type RunStatus, type Schedule } from "../../lib/api.ts";
import { chosenPayOut, ruleRemovalAsk } from "../../lib/asks.ts";
import { compare, day, money, short } from "../../lib/format.ts";
import { useChains, useSchedules } from "../../lib/queries.ts";
import { RUN_SIGNER, runLabel } from "../../lib/schedule-words.ts";
import { useSession } from "../../lib/session.tsx";
import { ChainTag } from "../../ui/brand.tsx";
import { PolicyNote } from "../../ui/policy-note.tsx";
import { EmptyState, ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill, type Tone } from "../../ui/status.tsx";
import { WatchOnly } from "../../ui/invoice-parts.tsx";
import "../../styles/pay.css";
import "../../styles/schedules.css";

const CADENCE: { days: number; label: string }[] = [
  { days: 7, label: "Weekly" },
  { days: 14, label: "Every two weeks" },
  { days: 30, label: "Every 30 days" },
  { days: 1, label: "Daily" },
];
const AMOUNT = /^\d+(\.\d{1,6})?$/;

const RUN_TONE: Record<RunStatus, Tone> = {
  ready: "signal",
  paying: "moving",
  paid: "done",
  needs_attention: "warn",
  skipped: "split",
  limit_reached: "warn",
};

/** What the API hands back to sign: a consent transaction for a Stellar account, or the rule change for a passkey account. */
type Asked = Schedule & ({ transaction: string } | { func: string; auth: string[] });

/** Sends a passkey account's signed rule change and reads the rule id it got, or proves the rule is gone. */
async function relayRule(func: string, auth: string[]): Promise<{ hash: string; ruleId: () => Promise<number> }> {
  const { addedRule, relay } = await import("../../lib/passkey.ts");
  const { hash } = await relay(func, auth);
  return { hash, ruleId: () => addedRule(hash) };
}

const cadence = (days: number): string => CADENCE.find((entry) => entry.days === days)?.label.toLowerCase() ?? `every ${days} days`;
const todayUtc = (): string => new Date().toISOString().slice(0, 10);

interface Draft {
  destination: string;
  recipient: string;
  amount: string;
  everyDays: number;
  startsOn: string;
  endsOn: string;
  maxTotal: string;
  memo: string;
  allowCredit: boolean;
  /** The most a run may let Circle keep, for a passkey account's rule. */
  feeCap: string;
}

function readDraft(draft: Draft): string | null {
  const recipient = draft.recipient.trim();
  if (!isAddress(recipient, { strict: false })) return "Enter the recipient's address. It starts with 0x and has 40 more characters.";
  const mixed = /[a-f]/.test(recipient.slice(2)) && /[A-F]/.test(recipient.slice(2));
  if (mixed && !isAddress(recipient)) return "The capital letters don't match this address's checksum. Copy it again in full.";
  if (!AMOUNT.test(draft.amount.trim()) || compare(draft.amount.trim(), "0") <= 0) return "Enter what each run pays, like 25 or 12.50.";
  if (!AMOUNT.test(draft.maxTotal.trim()) || compare(draft.maxTotal.trim(), draft.amount.trim()) < 0) return "The limit has to cover at least one run.";
  if (!AMOUNT.test(draft.feeCap.trim())) return "Enter the most each run may pay Circle in fees, like 0.50.";
  if (draft.memo.trim() === "") return "Say what the payments are for, such as the invoice they pay.";
  if (draft.endsOn !== "" && draft.endsOn < draft.startsOn) return "The last run can't come before the first.";
  return null;
}

function NewSchedule({ vault, onDone }: { vault: string; onDone: () => void }): ReactNode {
  const { sign, signAuth, viewer } = useSession();
  const passkey = viewer.kind === "owner" && viewer.passkey !== null;
  const payouts = useChains().data?.filter(({ payout }) => payout) ?? [];
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>({
    destination: "base-sepolia",
    recipient: "",
    amount: "",
    everyDays: 7,
    startsOn: todayUtc(),
    endsOn: "",
    maxTotal: "",
    memo: "",
    allowCredit: false,
    feeCap: "0.50",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  /** A passkey account's rule that landed but wasn't confirmed yet, so a retry confirms it instead of adding another. */
  const [landed, setLanded] = useState<{ id: string; ruleId: number; hash: string } | null>(null);
  const change = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const confirm = async (added: { id: string; ruleId: number; hash: string }) => {
    setLanded(added);
    await api.post<Schedule>(`/schedules/${added.id}/confirm`, { ruleId: added.ruleId, hash: added.hash });
    setLanded(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = landed ? null : readDraft(draft);
    setError(problem);
    if (problem) return;
    setPending(true);
    try {
      if (landed) {
        await confirm(landed);
        await client.invalidateQueries({ queryKey: ["vault", vault, "schedules"] });
        return onDone();
      }
      const asked = await api.post<Asked>("/schedules", {
        vault,
        destination: draft.destination,
        recipient: getAddress(draft.recipient.trim()),
        amount: draft.amount.trim(),
        everyDays: draft.everyDays,
        startsOn: draft.startsOn,
        ...(draft.endsOn ? { endsOn: draft.endsOn } : {}),
        maxTotal: draft.maxTotal.trim(),
        memo: draft.memo.trim(),
        allowCredit: passkey ? false : draft.allowCredit,
      });
      if ("func" in asked) {
        const sent = await relayRule(asked.func, await signAuth(asked.auth, "Add this schedule to your account", [{ kind: "payout_rule", vault, chosen: chosenPayOut(draft) }]));
        await confirm({ id: asked.id, ruleId: await sent.ruleId(), hash: sent.hash });
      } else {
        await api.post<Schedule>(`/schedules/${asked.id}/confirm`, { transaction: await sign(asked.transaction) });
      }
      await client.invalidateQueries({ queryKey: ["vault", vault, "schedules"] });
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="form card card-pad schedule-form" onSubmit={(event) => void submit(event)} noValidate>
      <h2>New schedule</h2>
      <div className="field">
        <label htmlFor="memo">What it pays</label>
        <input id="memo" className="input" placeholder="Studio rent, invoice KS-0142" maxLength={120} value={draft.memo} onChange={(event) => change({ memo: event.target.value })} />
      </div>
      {payouts.length > 1 && (
        <fieldset className="field">
          <legend>Arrives on</legend>
          <div className="segmented" role="radiogroup" aria-label="Chain each run arrives on">
            {payouts.map((chain) => (
              <button key={chain.key} type="button" role="radio" aria-checked={chain.key === draft.destination} onClick={() => change({ destination: chain.key })}>
                <ChainTag chain={chain.key} label={chain.name} />
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="field">
        <label htmlFor="schedule-recipient">Recipient</label>
        <input id="schedule-recipient" className="input input-address" placeholder="0x…" autoComplete="off" spellCheck={false} value={draft.recipient} onChange={(event) => change({ recipient: event.target.value })} />
      </div>
      <div className="schedule-pair">
        <div className="field">
          <label htmlFor="schedule-amount">Each run pays</label>
          <div className="input-wrap">
            <input id="schedule-amount" className="input" inputMode="decimal" placeholder="25.00" value={draft.amount} onChange={(event) => change({ amount: event.target.value.replace(",", ".") })} />
            <span className="unit">USDC</span>
          </div>
        </div>
        <div className="field">
          <label htmlFor="schedule-limit">Never more than, in total</label>
          <div className="input-wrap">
            <input id="schedule-limit" className="input" inputMode="decimal" placeholder="300.00" value={draft.maxTotal} onChange={(event) => change({ maxTotal: event.target.value.replace(",", ".") })} />
            <span className="unit">USDC</span>
          </div>
        </div>
      </div>
      <fieldset className="field">
        <legend>How often</legend>
        <div className="segmented" role="radiogroup" aria-label="How often it runs">
          {CADENCE.map(({ days, label }) => (
            <button key={days} type="button" role="radio" aria-checked={draft.everyDays === days} onClick={() => change({ everyDays: days })}>
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="schedule-pair">
        <div className="field">
          <label htmlFor="schedule-start">First run, UTC</label>
          <input id="schedule-start" className="input" type="date" min={todayUtc()} value={draft.startsOn} onChange={(event) => change({ startsOn: event.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="schedule-end">
            Last run <small>optional</small>
          </label>
          <input id="schedule-end" className="input" type="date" min={draft.startsOn} value={draft.endsOn} onChange={(event) => change({ endsOn: event.target.value })} />
        </div>
      </div>
      {passkey ? (
        <>
          <div className="field">
            <label htmlFor="schedule-fee">Most each run may pay Circle in fees</label>
            <div className="input-wrap">
              <input id="schedule-fee" className="input" inputMode="decimal" value={draft.feeCap} aria-describedby="schedule-fee-note" onChange={(event) => change({ feeCap: event.target.value.replace(",", ".") })} />
              <span className="unit">USDC</span>
            </div>
            <p id="schedule-fee-note" className="hint">
              Circle's fee is added to what each run pays. The rule allows up to three times today's fee, so a rise doesn't stop the schedule, and your passkey won't sign a rule that allows more than this.
            </p>
          </div>
          <p className="hint">
            Your passkey signs once to add this schedule to your account as a rule. Veltrin's scheduler key then pays each run on its due date from the vault's cash, without asking you again. The rule lets that key pay this recipient on this chain, up to a run's amount plus this fee, at most once each interval, and call nothing else. The total limit and the last run are kept by Veltrin's API. Removing the rule stops it. Veltrin pays the network fee.
          </p>
          <PolicyNote />
        </>
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={draft.allowCredit} onChange={(event) => change({ allowCredit: event.target.checked })} />
            <span>
              Let a run borrow or sell when cash is short
              <small>Off, each run pays from cash only. You still review and sign every run.</small>
            </span>
          </label>
          <p className="hint">Your wallet asks you to sign once to confirm the schedule is yours. Nothing is sent and nothing is paid.</p>
        </>
      )}
      {error && <InlineError>{error}</InlineError>}
      <div className="actions">
        <button type="submit" className="btn btn-signal" disabled={pending}>
          {pending ? <LoaderCircle className="i spin" aria-hidden="true" /> : <CalendarPlus className="i" aria-hidden="true" />}
          {landed ? "Confirm the schedule" : "Sign and save"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Stops a schedule once the owner signs for it. A wallet signs a transaction that can never land. A
 * passkey account removes the schedule's rule from itself, which takes away all the scheduler key could do.
 */
function CancelSchedule({ schedule }: { schedule: Schedule }): ReactNode {
  const { sign, signAuth, viewer } = useSession();
  const passkey = viewer.kind === "owner" && viewer.passkey !== null;
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = async () => {
    setPending(true);
    setError(null);
    try {
      const asked = await api.post<Asked>(`/schedules/${schedule.id}/cancel`, {});
      if ("func" in asked) {
        await relayRule(asked.func, await signAuth(asked.auth, "Remove this schedule from your account", [ruleRemovalAsk(schedule.rule?.ruleId)]));
        await api.post<Schedule>(`/schedules/${schedule.id}/cancel/confirm`, {});
      } else {
        await api.post<Schedule>(`/schedules/${schedule.id}/cancel/confirm`, { transaction: await sign(asked.transaction) });
      }
      await client.invalidateQueries({ queryKey: ["vault", schedule.vault, "schedules"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setPending(false);
    }
  };

  if (!asking) {
    return (
      <div className="schedule-cancel">
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAsking(true)}>
          <CalendarOff className="i" aria-hidden="true" />
          Cancel this schedule
        </button>
      </div>
    );
  }
  return (
    <div className="schedule-cancel" role="group" aria-label="Cancel this schedule">
      <p>
        No run opens after this, and the schedule leaves this list. Paid runs stay paid.{" "}
        {passkey ? "Your passkey signs once to remove the schedule's rule from your account. Veltrin pays the network fee." : "Your wallet signs a message that can never land on chain, so it costs nothing."}
      </p>
      {error && <InlineError>{error}</InlineError>}
      <div className="actions">
        <button type="button" className="btn btn-signal btn-sm" onClick={() => void cancel()} disabled={pending}>
          {pending ? <LoaderCircle className="i spin" aria-hidden="true" /> : <PenLine className="i" aria-hidden="true" />}
          Sign to cancel
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAsking(false)} disabled={pending}>
          Keep it
        </button>
      </div>
    </div>
  );
}

export function ScheduleCard({ schedule, canSign }: { schedule: Schedule; canSign: boolean }): ReactNode {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const review = async () => {
    setPending(true);
    setError(null);
    try {
      const quote = await api.post<Quote>("/quotes", { schedule: schedule.id });
      navigate(`/app/pay/new?quote=${quote.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setPending(false);
    }
  };

  return (
    <article className="card card-pad schedule">
      <header className="schedule-head">
        <div>
          <h3>{schedule.memo}</h3>
          <p>
            {money(schedule.amount)} USDC {cadence(schedule.everyDays)} to <code>{short(schedule.recipient)}</code> on <ChainTag chain={schedule.destinationChain} label={schedule.destination} />
          </p>
        </div>
        {schedule.open && canSign && schedule.signedBy === "owner" && (
          <button type="button" className="btn btn-signal btn-sm" onClick={() => void review()} disabled={pending}>
            {pending ? <LoaderCircle className="i spin" aria-hidden="true" /> : <PenLine className="i" aria-hidden="true" />}
            Review and sign the {day(schedule.open)} run
          </button>
        )}
      </header>
      {error && <InlineError>{error}</InlineError>}
      <dl className="kv schedule-terms">
        <div>
          <dt>Funding</dt>
          <dd>{schedule.funding}</dd>
        </div>
        <div>
          <dt>Each run is signed by</dt>
          <dd>{RUN_SIGNER[schedule.signedBy]}</dd>
        </div>
        <div>
          <dt>Paid so far</dt>
          <dd>
            {money(schedule.claimedTotal)} of {money(schedule.maxTotal)} USDC
          </dd>
        </div>
        <div>
          <dt>A missed run</dt>
          <dd>{schedule.missedRuns}</dd>
        </div>
        <div>
          <dt>Coming up</dt>
          <dd>{schedule.upcoming.length > 0 ? schedule.upcoming.map((dueOn) => day(dueOn)).join(", ") : schedule.endsOn ? `Ends ${day(schedule.endsOn)}` : "None"}</dd>
        </div>
      </dl>
      {schedule.runs.length > 0 && (
        <ol className="schedule-runs" aria-label="Runs so far">
          {schedule.runs.map((run) => (
            <li key={run.dueOn}>
              <span>{day(run.dueOn)}</span>
              <Pill tone={RUN_TONE[run.status]}>{runLabel(run.status, schedule.signedBy)}</Pill>
              {run.transfer && <Link to={`/app/pay/${run.transfer}`}>Receipt</Link>}
            </li>
          ))}
        </ol>
      )}
      {canSign && <CancelSchedule schedule={schedule} />}
    </article>
  );
}

export function PayScheduled(): ReactNode {
  const { vault, canSign, viewer } = useSession();
  const passkey = viewer.kind === "owner" && viewer.passkey !== null;
  const schedules = useSchedules(vault);
  const [composing, setComposing] = useState(false);

  return (
    <div className="pay schedules">
      <section className="page-head">
        <div>
          <h1>Pay on a schedule.</h1>
          <p>
            {passkey
              ? "You sign a schedule once. Veltrin's scheduler key then pays each run from the vault's cash, until you cancel the schedule or it reaches its limit. A missed run is skipped, never paid late or twice."
              : "Each run is a quote you review and sign, paid from cash unless you allow more. A run you miss is skipped, never paid late or twice."}
          </p>
        </div>
        <div className="actions">
          {canSign && vault && !composing && (
            <button type="button" className="btn btn-signal" onClick={() => setComposing(true)}>
              <CalendarPlus className="i" aria-hidden="true" />
              New schedule
            </button>
          )}
        </div>
      </section>
      {!canSign && <WatchOnly>Setting up a schedule takes the vault owner's signature.</WatchOnly>}
      {composing && vault && <NewSchedule vault={vault} onDone={() => setComposing(false)} />}
      {schedules.isPending && (
        <Loading label="Reading your schedules">
          <Skeleton width="100%" height={180} radius={16} />
        </Loading>
      )}
      {schedules.isError && <ErrorState title="Your schedules didn't load" error={schedules.error} retry={() => void schedules.refetch()} />}
      {schedules.data && schedules.data.length === 0 && !composing && (
        <EmptyState icon={CalendarClock} title="No schedules yet">
          Rent, a retainer or a contractor's monthly invoice: set it once, and {passkey ? "Veltrin's scheduler key pays each run from cash on the day it falls due" : "each run waits for your signature on the day it falls due"}.
        </EmptyState>
      )}
      {schedules.data && schedules.data.length > 0 && (
        <div className="stack">
          {schedules.data.map((schedule) => (
            <ScheduleCard key={schedule.id} schedule={schedule} canSign={canSign} />
          ))}
        </div>
      )}
    </div>
  );
}
