import { useMutation } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft, FileText, LoaderCircle, PenLine } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { api, type Invoice, type Prepared } from "../../lib/api.ts";
import { STEP_LABEL, useSignedAction } from "../../lib/actions.ts";
import { compare, day, money } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { BaseTag, Logo, StellarTag } from "../../ui/brand.tsx";
import { WatchOnly } from "../../ui/invoice-parts.tsx";
import { InlineError } from "../../ui/states.tsx";
import "../../styles/invoices.css";

const MAX_TITLE = 80;
const AMOUNT = /^\d+(\.\d{1,6})?$/;

interface Draft {
  title: string;
  amount: string;
  dueOn: string;
}

type Problems = Partial<Record<keyof Draft, string>>;

const today = (): string => new Date().toISOString().slice(0, 10);

function check({ title, amount, dueOn }: Draft): Problems {
  const problems: Problems = {};
  const name = title.trim();
  if (name.length === 0) problems.title = "Give it a title the payer will recognise.";
  else if (name.length > MAX_TITLE) problems.title = `Keep it to ${MAX_TITLE} characters.`;
  if (!AMOUNT.test(amount.trim())) problems.amount = "Enter an amount like 25 or 12.50, with at most six decimals.";
  else if (compare(amount.trim(), "0") <= 0) problems.amount = "The amount has to be above zero.";
  else if (compare(amount.trim(), "1000000") > 0) problems.amount = "One invoice can ask for at most 1,000,000 USDC.";
  if (dueOn && dueOn < today()) problems.dueOn = "Pick today or a later date.";
  return problems;
}

/** What the payer will see on the checkout page, as it is being typed. */
function Preview({ draft }: { draft: Draft }): ReactNode {
  const valid = AMOUNT.test(draft.amount.trim()) && compare(draft.amount.trim(), "0") > 0;
  return (
    <aside className="aside-card inv-preview" aria-label="What the payer sees">
      <h2 className="section-title">What the payer sees</h2>
      <div className="inv-preview-panel">
        <div className="chip">
          <div className="line">
            <FileText className="i" aria-hidden="true" />
            <b>{draft.title.trim() || "Your invoice title"}</b>
          </div>
          <div className="line">
            <b className="num">{valid ? money(draft.amount.trim()) : "0.00"} USDC</b>
            <span className="muted">{draft.dueOn ? `due ${day(draft.dueOn)}` : "no due date"}</span>
          </div>
        </div>
        <div className="chip">
          <div className="line">
            <BaseTag label="From Base Sepolia" />
            <ArrowRight className="i" aria-hidden="true" />
            <StellarTag label="Your vault" />
          </div>
          <div className="muted">Through Circle CCTP. The amount is locked.</div>
        </div>
      </div>
      <p className="hint">Opening the invoice deploys its own address on Stellar. It costs a small testnet fee and one signature.</p>
    </aside>
  );
}

export function InvoiceNew(): ReactNode {
  const { vault, canSign } = useSession();
  const navigate = useNavigate();
  const ids = useId();
  const signer = useSignedAction();
  const [draft, setDraft] = useState<Draft>({ title: "", amount: "", dueOn: "" });
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState<Invoice | null>(null);
  const problems = check(draft);
  const shown: Problems = touched ? problems : {};

  const create = useMutation({
    mutationFn: () =>
      api.post<{ invoice: Invoice; open: Prepared }>("/invoices", { vault, title: draft.title.trim(), amount: draft.amount.trim(), dueOn: draft.dueOn || null }),
  });

  const reopen = async () => {
    if (!saved) return;
    if (await signer.run(() => api.post<Prepared>(`/invoices/${saved.id}/open`), [{ kind: "open_invoice", vault: saved.vault, invoice: saved.id }])) navigate(`/app/invoices/${saved.id}`);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (Object.keys(problems).length > 0 || !canSign) return;
    const { invoice, open } = await create.mutateAsync().catch(() => ({ invoice: null, open: null }));
    if (!invoice || !open) return;
    setSaved(invoice);
    const relayed = await signer.run(() => Promise.resolve(open), [{ kind: "open_invoice", vault: invoice.vault, invoice: invoice.id }]);
    if (relayed) navigate(`/app/invoices/${invoice.id}`);
  };

  const busy = create.isPending || ["preparing", "signing", "sending"].includes(signer.step);
  const field = (name: keyof Draft) => ({
    id: `${ids}-${name}`,
    "aria-invalid": shown[name] ? true : undefined,
    "aria-describedby": shown[name] ? `${ids}-${name}-error` : undefined,
    disabled: busy || saved !== null,
  });

  return (
    <div>
      <section className="page-head">
        <div>
          <Link className="back-link" to="/app/receive">
            <ChevronLeft className="i" aria-hidden="true" />
            Get paid
          </Link>
          <h1>Ask for USDC from anyone on Base, Arbitrum, Ethereum or Polygon.</h1>
          <p>Name it, set the amount, and share the link. When it's paid, your rule splits it between your debt, your reserve and you.</p>
        </div>
      </section>
      <div className="two-col">
        <form className="form" onSubmit={(event) => void submit(event)} noValidate>
          <div className="field">
            <label htmlFor={`${ids}-title`}>
              Title<small>{draft.title.trim().length} of {MAX_TITLE}</small>
            </label>
            <input className="input" {...field("title")} value={draft.title} maxLength={MAX_TITLE + 20} placeholder="Design review, December" autoComplete="off" onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
            {shown.title && <InlineError>{shown.title}</InlineError>}
          </div>
          <div className="field">
            <label htmlFor={`${ids}-amount`}>Amount</label>
            <div className="input-wrap">
              <input className="input input-amount" {...field("amount")} value={draft.amount} inputMode="decimal" placeholder="0.00" autoComplete="off" onChange={(event) => setDraft({ ...draft, amount: event.target.value.replace(",", ".") })} />
              <span className="unit">
                <Logo name="usdc" size={18} decorative />
                USDC
              </span>
            </div>
            {shown.amount ? <InlineError>{shown.amount}</InlineError> : <p className="hint">The payer adds Circle's fee on top, so the full amount reaches your vault.</p>}
          </div>
          <div className="field">
            <label htmlFor={`${ids}-dueOn`}>
              Due date<small>Optional</small>
            </label>
            <input className="input" type="date" {...field("dueOn")} value={draft.dueOn} min={today()} onChange={(event) => setDraft({ ...draft, dueOn: event.target.value })} />
            {shown.dueOn && <InlineError>{shown.dueOn}</InlineError>}
          </div>

          {create.isError && <InlineError>{create.error.message}</InlineError>}

          {saved && signer.step === "failed" && (
            <div className="notice notice-warn" role="alert">
              <PenLine className="i" aria-hidden="true" />
              <div>
                <b>Your invoice is saved, but its address isn't open yet.</b>
                <p>{signer.error} You can sign again now or open it later from the invoice.</p>
                <div className="actions">
                  <button type="button" className="btn btn-signal btn-sm" onClick={() => void reopen()}>
                    Sign again
                  </button>
                  <Link className="btn btn-quiet btn-sm" to={`/app/invoices/${saved.id}`}>
                    Go to the invoice
                  </Link>
                </div>
              </div>
            </div>
          )}

          {!saved || signer.step !== "failed" ? (
            <div className="form-actions">
              <button type="submit" className="btn btn-signal btn-lg" disabled={!canSign || busy} aria-describedby={!canSign ? `${ids}-watch` : undefined}>
                {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : <PenLine className="i" aria-hidden="true" />}
                {create.isPending ? "Saving the invoice" : busy ? STEP_LABEL[signer.step] : "Create and sign to open it"}
              </button>
              <span className="hint">Testnet only. Nothing moves until someone pays the link.</span>
            </div>
          ) : null}
          {!canSign && (
            <div id={`${ids}-watch`}>
              <WatchOnly>Creating an invoice takes the owner's signature.</WatchOnly>
            </div>
          )}
        </form>
        <Preview draft={draft} />
      </div>
    </div>
  );
}
