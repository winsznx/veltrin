import { ChevronRight, CircleCheck, ExternalLink, Eye, KeyRound, LoaderCircle, Vault, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { STEP_LABEL, useSignedAction } from "../../lib/actions.ts";
import { api, type ForSigners, type Prepared } from "../../lib/api.ts";
import { short } from "../../lib/format.ts";
import { DEMO_VAULT, useSession } from "../../lib/session.tsx";
import { Logo } from "../../ui/brand.tsx";
import { CopyButton, stellarExpert } from "../../ui/copy.tsx";
import { EmptyState, ErrorState, InlineError, Loading, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { WalletMark } from "../../ui/wallet-mark.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";
import "../../styles/manage.css";

const POOL = "CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM";

function ConnectToCreate(): ReactNode {
  const { watchDemo } = useSession();
  const [picker, setPicker] = useState(false);
  return (
    <>
      <EmptyState
        icon={Vault}
        title="Connect a wallet to create your vault"
        actions={
          <>
            <button type="button" className="btn btn-signal" onClick={() => setPicker(true)}>
              <WalletIcon className="i" aria-hidden="true" />
              Connect wallet
            </button>
            <Link className="btn btn-quiet" to="/start">
              <KeyRound className="i" aria-hidden="true" />
              Start with a passkey
            </Link>
            <button type="button" className="btn btn-quiet" onClick={watchDemo}>
              <Eye className="i" aria-hidden="true" />
              Watch the demo vault
            </button>
          </>
        }
      >
        Your vault belongs to your Stellar account or passkey account. Only that account can move money out of it.
      </EmptyState>
      <WalletPicker open={picker} onClose={() => setPicker(false)} next="/app/vault/new" />
    </>
  );
}

function Steps({ passkey }: { passkey: boolean }): ReactNode {
  return (
    <ol className="vault-steps">
      <li>
        <span>
          <b>Create the vault.</b> {passkey ? "Your passkey signs once, and Veltrin's fee relay pays the network fee." : "One transaction from your wallet. Your account pays the network fee in XLM."}
        </span>
      </li>
      <li>
        <span>
          <b>Add XLM.</b> It's pledged in the Blend pool and opens credit you can pay from.
        </span>
      </li>
      <li>
        <span>
          <b>Pay or get paid.</b> Pay anyone on Base, Arbitrum, Ethereum or Polygon through Circle. Income comes back and repays by your rule.
        </span>
      </li>
    </ol>
  );
}

export function VaultNew(): ReactNode {
  const { viewer, lookup } = useSession();
  const signed = useSignedAction();
  const navigate = useNavigate();

  if (viewer.kind === "none") return <ConnectToCreate />;
  if (viewer.kind === "demo")
    return (
      <EmptyState
        icon={Eye}
        title="The demo vault already exists"
        actions={
          <Link className="btn btn-signal" to="/app">
            Open the demo vault
          </Link>
        }
      >
        You're watching vault {short(DEMO_VAULT)} on testnet. Connect your own wallet to create a vault of your own.
      </EmptyState>
    );
  if (lookup.error) return <ErrorState title="Your vault couldn't be looked up" error={lookup.error} retry={lookup.retry} />;
  if (lookup.pending || viewer.vault === null)
    return (
      <Loading label="Working out your vault's address">
        <section className="page-head">
          <div>
            <Skeleton width="48%" height={44} />
            <Skeleton width="64%" height={18} style={{ marginTop: 14 }} />
          </div>
        </section>
        <Skeleton width="100%" height={260} radius={16} />
      </Loading>
    );

  const vault = viewer.vault;
  if (viewer.deployed && signed.step !== "done")
    return (
      <EmptyState
        icon={CircleCheck}
        title="Your vault is ready"
        actions={
          <Link className="btn btn-signal" to="/app">
            Open your vault
          </Link>
        }
      >
        Vault {short(vault)} already belongs to {short(viewer.account)}. Each account has exactly one.
      </EmptyState>
    );

  const busy = signed.step === "preparing" || signed.step === "signing" || signed.step === "sending";
  const create = () => {
    void signed.run(() => api.post<Prepared | ForSigners>(`/accounts/${viewer.account}/vault`), [{ kind: "deploy_vault" }]).then((relayed) => {
      if (relayed?.confirmed) navigate("/app/fund");
    });
  };

  return (
    <div className="manage">
      <section className="page-head">
        <div>
          <h1>Create your vault.</h1>
          <p>
            {viewer.passkey ? "One signature from your passkey" : "One transaction"} creates a vault that only your account controls. Its address follows from your account, so it is always the same vault.
          </p>
        </div>
      </section>
      <div className="two-col">
        <section className="card card-pad vault-new">
          <dl className="kv">
            <div>
              <dt>Owner</dt>
              <dd className="vault-owner">
                <WalletMark wallet={viewer.wallet} size={20} />
                {short(viewer.account)}
              </dd>
            </div>
            <div>
              <dt>Vault address</dt>
              <dd className="vault-addr">
                <code>{vault}</code>
                <CopyButton value={vault} label="Copy vault address" />
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{signed.step === "done" ? <Pill tone="done">Created</Pill> : <Pill tone="split">Not created yet</Pill>}</dd>
            </div>
            <div>
              <dt>Lends and borrows in</dt>
              <dd>
                <a className="link" href={stellarExpert("contract", POOL)} target="_blank" rel="noreferrer">
                  Blend v2.1 pool {short(POOL)}
                  <ExternalLink className="i" aria-hidden="true" />
                </a>
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd className="vault-owner">
                <Logo name="stellar" size={16} decorative />
                Stellar testnet
              </dd>
            </div>
          </dl>
          <div className="form-actions vault-cta">
            {signed.step === "done" && signed.result ? (
              <>
                <Link className="btn btn-signal" to="/app/fund">
                  Add funds
                  <ChevronRight className="i" aria-hidden="true" />
                </Link>
                <a className="link" href={stellarExpert("tx", signed.result.hash)} target="_blank" rel="noreferrer">
                  {signed.result.confirmed ? "Created in" : "Sent as"} {short(signed.result.hash, 6, 4)}
                  <ExternalLink className="i" aria-hidden="true" />
                </a>
              </>
            ) : (
              <button type="button" className="btn btn-signal btn-lg" onClick={create} disabled={busy}>
                {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : <Vault className="i" aria-hidden="true" />}
                {busy ? STEP_LABEL[signed.step] : "Create your vault"}
              </button>
            )}
          </div>
          <div aria-live="polite">
            {signed.step === "failed" && signed.error && <InlineError>{signed.error}</InlineError>}
            {signed.step === "done" && signed.result && !signed.result.confirmed && (
              <p className="hint">Stellar accepted it and no ledger has included it yet. This page updates once it lands.</p>
            )}
          </div>
        </section>
        <aside className="aside-card">
          <h2 className="aside-title">What happens next</h2>
          <Steps passkey={viewer.passkey !== null} />
        </aside>
      </div>
    </div>
  );
}
