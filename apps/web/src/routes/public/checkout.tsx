import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Circle, CircleAlert, CircleCheck, ExternalLink, FileX, LoaderCircle, Lock, Receipt, RefreshCw, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, ApiError, type Chain, type Checkout as CheckoutCalls, type Invoice } from "../../lib/api.ts";
import { balances, connectEvm, discoverWallets, EvmError, sendAndWait, switchTo, usdcUnits, type EvmWallet, type HelpLink } from "../../lib/evm.ts";
import { day, fromUnits, money, owed, short } from "../../lib/format.ts";
import { useChains, useInvoice } from "../../lib/queries.ts";
import { chainLogo, ChainTag, Logo } from "../../ui/brand.tsx";
import { CopyButton, evmExplorer } from "../../ui/copy.tsx";
import { DemoPayerCard, InvoiceProgress, PaymentRows } from "../../ui/invoice-parts.tsx";
import { EmptyState, ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { InvoicePill } from "../../ui/status.tsx";
import "../../styles/invoices.css";

type StepId = "connect" | "network" | "balance" | "approve" | "burn" | "report";
const steps = (source: Chain): { id: StepId; label: string }[] => [
  { id: "connect", label: "Connect your wallet" },
  { id: "network", label: `Switch to ${source.name}` },
  { id: "balance", label: "Check your USDC and gas" },
  { id: "approve", label: "Allow Circle to move the USDC" },
  { id: "burn", label: "Send it to the vault" },
  { id: "report", label: "Tell Veltrin to track it" },
];

interface Run {
  at: StepId | "done";
  failed: boolean;
  error: string | null;
  help: HelpLink | null;
  account: string | null;
  approve: `0x${string}` | null;
  burn: `0x${string}` | null;
  transfer: string | null;
  /** How long the API expects delivery to take, once it has built the calls. */
  landsIn: string | null;
}

const START: Run = { at: "connect", failed: false, error: null, help: null, account: null, approve: null, burn: null, transfer: null, landsIn: null };
const REPORT_TRIES = 6;
const REPORT_GAP_MS = 3_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The source chain may not have shown the burn to Veltrin's node yet, so a "not confirmed" answer is tried again. */
async function report(id: string, source: Chain, sourceTx: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { transfer } = await api.post<{ transfer: string }>(`/invoices/${id}/payments`, { sourceTx, chain: source.key });
      return transfer;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409) || attempt >= REPORT_TRIES) throw error;
      await wait(REPORT_GAP_MS);
    }
  }
}

function StepIcon({ state }: { state: "waiting" | "active" | "done" | "failed" }): ReactNode {
  if (state === "active") return <LoaderCircle className="i spin" aria-hidden="true" />;
  if (state === "done") return <CircleCheck className="i" aria-hidden="true" />;
  if (state === "failed") return <CircleAlert className="i" aria-hidden="true" />;
  return <Circle className="i" aria-hidden="true" />;
}

function Steps({ run, source }: { run: Run; source: Chain }): ReactNode {
  const all = steps(source);
  const at = run.at === "done" ? all.length : all.findIndex(({ id }) => id === run.at);
  const hash = (step: StepId) => (step === "approve" ? run.approve : step === "burn" ? run.burn : null);
  return (
    <ol className="steps" aria-live="polite">
      {all.map(({ id, label }, index) => {
        const state = index < at ? "done" : index === at ? (run.failed ? "failed" : "active") : "waiting";
        const tx = hash(id);
        return (
          <li key={id} data-state={state}>
            <StepIcon state={state} />
            <span>{label}</span>
            {tx && (
              <a className="hash link" href={evmExplorer(source.explorer, "tx", tx)} target="_blank" rel="noreferrer">
                {short(tx, 4, 4)}
                <ExternalLink className="i" aria-hidden="true" />
              </a>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function blockerFor(invoice: Invoice): string | null {
  if (invoice.status === "not_open") return "The owner hasn't opened this invoice yet, so its address can't receive money. Ask them to open it, then come back.";
  if (invoice.status === "paid") return "This invoice is already paid.";
  if (invoice.status === "paying") return "A payment is already on its way. Wait for it to land before sending more.";
  return null;
}

const checkoutPath = (invoice: string, source: Chain) => `/invoices/${invoice}/checkout?from=${source.key}`;

interface SourceChoice {
  source: Chain;
  sources: Chain[];
  pick: (key: string) => void;
}

function EvmPay({ invoice, choice: { source, sources, pick } }: { invoice: Invoice; choice: SourceChoice }): ReactNode {
  const client = useQueryClient();
  const wallets = useQuery({ queryKey: ["evm-wallets"], queryFn: () => discoverWallets(), staleTime: Infinity });
  const [run, setRun] = useState<Run | null>(null);
  const blocker = blockerFor(invoice);
  const running = run !== null && !run.failed && run.at !== "done";

  const fail = (state: Run, error: unknown) => setRun({ ...state, failed: true, error: error instanceof Error ? error.message : String(error), help: error instanceof EvmError ? error.help : null });

  const finish = async (state: Run, burn: `0x${string}`) => {
    let current: Run = { ...state, at: "report", failed: false, error: null, help: null, burn };
    setRun(current);
    try {
      const transfer = await report(invoice.id, source, burn);
      current = { ...current, at: "done", transfer };
      setRun(current);
      await client.invalidateQueries({ queryKey: ["invoice", invoice.id] });
    } catch (error) {
      fail(current, error);
    }
  };

  const pay = async ({ provider }: EvmWallet) => {
    let state: Run = { ...START };
    setRun(state);
    try {
      const account = await connectEvm(provider);
      state = { ...state, account, at: "network" };
      setRun(state);
      await switchTo(provider, source);
      state = { ...state, at: "balance" };
      setRun(state);
      const calls = await api.get<CheckoutCalls>(checkoutPath(invoice.id, source));
      state = { ...state, landsIn: calls.landsIn };
      const held = await balances(provider, calls.usdc, account);
      if (held.usdc < usdcUnits(calls.send))
        throw new EvmError(`This wallet holds ${money(fromUnits(held.usdc.toString(), 6))} USDC on ${source.name} and the payment needs ${owed(calls.send, 4)} with Circle's fee. Get test USDC from Circle's faucet, then try again.`, { label: "Open Circle's faucet", href: "https://faucet.circle.com" });
      if (held.gas === 0n) throw new EvmError(`This wallet has no ${source.gas.symbol} on ${source.name} to pay for gas. Get some for free from a faucet, then try again.`, { label: `Find test ${source.gas.symbol} for ${source.name}`, href: source.gasFaucet });
      const [approveCall, burnCall] = calls.calls;
      if (!approveCall || !burnCall) throw new EvmError("The checkout came back without its two calls. Reload the page and try again.");
      state = { ...state, at: "approve" };
      setRun(state);
      const approve = await sendAndWait(provider, source, account, approveCall);
      state = { ...state, approve, at: "burn" };
      setRun(state);
      const burn = await sendAndWait(provider, source, account, burnCall);
      await finish(state, burn);
    } catch (error) {
      fail(state, error);
    }
  };

  const burnSent = run?.burn !== null && run?.burn !== undefined;

  return (
    <section className="aside-card method" aria-labelledby="evm-pay">
      <h2 id="evm-pay">
        <Wallet className="i" aria-hidden="true" />
        Pay from your wallet
      </h2>
      <p>Two transactions in your wallet: one allows Circle to move exactly this amount, the next sends it. You pay a little {source.gas.symbol} on {source.name} for gas.</p>

      {sources.length > 1 && (
        <fieldset className="field">
          <legend>Pay from</legend>
          <div className="segmented" role="radiogroup" aria-label="Chain you pay from">
            {sources.map((chain) => (
              <button key={chain.key} type="button" role="radio" aria-checked={chain.key === source.key} className="segment" disabled={run !== null && run.at !== "connect" && !run.failed} onClick={() => pick(chain.key)}>
                <ChainTag chain={chain.key} label={chain.name} />
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {run && <Steps run={run} source={source} />}

      {run?.at === "done" && run.transfer && (
        <div className="notice notice-done">
          <CircleCheck className="i" aria-hidden="true" />
          <div>
            <b>Sent from {source.name}. Once Circle signs it, Veltrin delivers it.</b>
            <p>It usually lands in the vault in {run.landsIn ?? "about half a minute"}. This page follows it.</p>
            <div className="actions">
              <Link className="btn btn-quiet btn-sm" to={`/receipt/${run.transfer}`}>
                <Receipt className="i" aria-hidden="true" />
                Follow the receipt
              </Link>
            </div>
          </div>
        </div>
      )}

      {run?.failed && run.error && (
        <div className="notice notice-warn" role="alert">
          <CircleAlert className="i" aria-hidden="true" />
          <div>
            <b>{burnSent ? `Your payment left ${source.name}. Don't pay again.` : "Nothing was paid."}</b>
            <p>{run.error}</p>
            {run.help && (
              <div className="actions">
                <a className="btn btn-quiet btn-sm" href={run.help.href} target="_blank" rel="noreferrer">
                  <ExternalLink className="i" aria-hidden="true" />
                  {run.help.label}
                </a>
              </div>
            )}
            {burnSent && run.burn && (
              <div className="actions">
                <button type="button" className="btn btn-signal btn-sm" onClick={() => void finish(run, run.burn!)}>
                  <RefreshCw className="i" aria-hidden="true" />
                  Report it again
                </button>
                <CopyButton value={run.burn} label={`Copy the ${source.name} transaction hash`} />
              </div>
            )}
          </div>
        </div>
      )}

      {!burnSent && run?.at !== "done" && (
        <>
          {wallets.isPending && (
            <div className="evm-wallets" aria-busy="true">
              <div className="wallet-row">
                <Skeleton width={32} height={32} radius={9} />
                <Skeleton width={130} />
              </div>
            </div>
          )}
          {wallets.data && wallets.data.length === 0 && (
            <p className="hint">No EVM wallet found in this browser. Install one like MetaMask or Coinbase Wallet, or use the demo payer below.</p>
          )}
          {wallets.data && wallets.data.length > 0 && (
            <ul className="evm-wallets">
              {wallets.data.map((wallet) => (
                <li key={wallet.id}>
                  <button type="button" className="wallet-row" disabled={blocker !== null || running} onClick={() => void pay(wallet)}>
                    {wallet.icon ? (
                      <img src={wallet.icon} alt="" width={32} height={32} />
                    ) : (
                      <span className="wallet-glyph">
                        <Wallet className="i" aria-hidden="true" />
                      </span>
                    )}
                    <span className="wallet-name">{run?.failed ? `Try again with ${wallet.name}` : `Pay with ${wallet.name}`}</span>
                    <span className="wallet-state">{money(invoice.amount)} USDC</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {blocker && <InlineError>{blocker}</InlineError>}
        </>
      )}
    </section>
  );
}

function Summary({ invoice, source }: { invoice: Invoice; source: Chain | undefined }): ReactNode {
  const open = invoice.status !== "not_open" && invoice.status !== "paid";
  const calls = useQuery({
    queryKey: ["checkout", invoice.id, source?.key],
    queryFn: () => api.get<CheckoutCalls>(checkoutPath(invoice.id, source!)),
    enabled: open && source !== undefined,
    staleTime: 60_000,
    retry: false,
  });
  return (
    <div className="card card-pad checkout-facts">
      <InvoiceProgress invoice={invoice} />
      <dl className="kv checkout-kv">
        <div>
          <dt>Status</dt>
          <dd>
            <InvoicePill status={invoice.status} />
          </dd>
        </div>
        {invoice.status === "paid" ? null : (
          <>
            <div>
              <dt>Circle fee, at most</dt>
              <dd>{calls.data ? `${owed(calls.data.maxFee, 4)} USDC` : open && calls.isPending ? <Skeleton width={80} /> : "Set when you pay"}</dd>
            </div>
            <div>
              <dt>You send</dt>
              <dd>{calls.data ? `${owed(calls.data.send, 4)} USDC` : open && calls.isPending ? <Skeleton width={80} /> : "Set when you pay"}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Pays into</dt>
          <dd>
            <span className="addr">
              <code>{short(invoice.collection)}</code>
              <CopyButton value={invoice.collection} label="Copy the Stellar address" />
            </span>
          </dd>
        </div>
        <div>
          <dt>Due</dt>
          <dd>{invoice.dueOn ? day(invoice.dueOn) : "No due date"}</dd>
        </div>
      </dl>
    </div>
  );
}

function CheckoutSkeleton(): ReactNode {
  return (
    <Loading label="Reading the invoice">
      <div className="checkout">
        <section className="checkout-head">
          <Skeleton width={90} height={16} />
          <Skeleton width="90%" height={48} style={{ marginTop: 12 }} />
          <Skeleton width="60%" height={48} style={{ marginTop: 6 }} />
          <Skeleton width="80%" height={18} style={{ marginTop: 18 }} />
          <Skeleton width="100%" height={210} radius={16} style={{ marginTop: 28 }} />
        </section>
        <div className="methods">
          <Skeleton width="100%" height={260} radius={18} />
          <Skeleton width="100%" height={200} radius={18} />
        </div>
      </div>
    </Loading>
  );
}

/** The payer's page. No login: the link is the invitation, and the invoice fixes the amount. */
export function Checkout(): ReactNode {
  const { id } = useParams();
  const invoice = useInvoice(id);
  const [search] = useSearchParams();
  const [picked, setPicked] = useState<string | null>(null);
  const sources = useChains().data?.filter(({ income }) => income) ?? [];
  const source = sources.find(({ key }) => key === (picked ?? search.get("from"))) ?? sources[0];
  const sourceLogo = source && chainLogo(source.key);

  if (invoice.isPending) return <CheckoutSkeleton />;
  if (invoice.isError) {
    if (invoice.error instanceof ApiError && invoice.error.status === 404)
      return (
        <EmptyState
          icon={FileX}
          title="There's no invoice at this link"
          actions={
            <Link className="btn btn-quiet" to="/">
              What is Veltrin
            </Link>
          }
        >
          Check the link with whoever sent it. It may be mistyped or cut short.
        </EmptyState>
      );
    return <ErrorState title="The invoice didn't load" error={invoice.error} retry={() => void invoice.refetch()} />;
  }

  const data = invoice.data;
  const latest = data.payments.at(-1);
  return (
    <div className="checkout">
      <section className="checkout-head">
        <span className="label">
          <Lock className="i" aria-hidden="true" />
          Checkout
        </span>
        <h1>
          {data.status === "paid" ? "Paid" : "Pay"} {money(data.amount)} USDC for {data.title}.
        </h1>
        <p>
          {data.status === "paid"
            ? "It went through Circle CCTP to the owner's vault on Stellar, and the owner's rule split it when it landed."
            : `It goes from ${source?.name ?? "your chain"} to the owner's vault on Stellar through Circle CCTP. The invoice fixes the amount, and the owner's rule splits it when it lands.`}
        </p>
        <div className="route-mini" aria-label={`${source?.name ?? "Your chain"} to Circle CCTP to the vault on Stellar`}>
          <span className="hop">
            {sourceLogo && <Logo name={sourceLogo} size={18} decorative />}
            {source?.name ?? "Your chain"}
          </span>
          <span className="solid" />
          <span className="hop">
            <Logo name="circle" size={18} decorative />
            Circle CCTP
          </span>
          <span className="dash" />
          <span className="hop">
            <Logo name="stellar" size={18} decorative />
            Vault on Stellar
          </span>
        </div>
        <Summary invoice={data} source={source} />
        {data.payments.length > 0 && (
          <section className="checkout-payments">
            <div className="section-head">
              <h2>Payments</h2>
            </div>
            <div className="card card-pad">
              <PaymentRows invoice={data} href={(transfer) => `/receipt/${transfer}`} />
            </div>
          </section>
        )}
      </section>
      <div className="methods">
        {data.status === "paid" ? (
          <section className="aside-card done-card">
            <CircleCheck className="i done-icon" aria-hidden="true" />
            <h2>This invoice is paid.</h2>
            <p>
              {money(data.received)} USDC landed in the owner's vault on Stellar. Each payment has a receipt with both chains' hashes.
            </p>
            {latest && (
              <Link className="btn btn-quiet btn-sm" to={`/receipt/${latest.transfer}`}>
                <Receipt className="i" aria-hidden="true" />
                See the receipt
              </Link>
            )}
          </section>
        ) : (
          <>
            {source ? <EvmPay key={source.key} invoice={data} choice={{ source, sources, pick: setPicked }} /> : <Skeleton width="100%" height={260} radius={18} />}
            <DemoPayerCard invoice={data} />
          </>
        )}
        <p className="hint checkout-test">
          <Lock className="i" aria-hidden="true" />
          Testnet only. No real money moves.
        </p>
      </div>
    </div>
  );
}
