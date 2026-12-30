import { ChevronRight, CircleCheck, ExternalLink, KeyRound, LifeBuoy, LoaderCircle, Vault } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import type { StarterStatus } from "../../lib/api.ts";
import { short } from "../../lib/format.ts";
import type { RecoveryKey } from "../../lib/recovery-key.ts";
import { StellarTag } from "../../ui/brand.tsx";
import { stellarExpert } from "../../ui/copy.tsx";
import { RecoveryKeyPanel } from "../../ui/recovery-key-panel.tsx";
import { InlineError } from "../../ui/states.tsx";
import { stateOf, type StepState } from "./setup-stage.ts";
import type { PasskeySetupState } from "./use-passkey-setup.ts";

function Step({ number, title, state, children }: { number: number; title: string; state: StepState; children: ReactNode }): ReactNode {
  return (
    <li className={`setup-step is-${state}`} aria-current={state === "current" ? "step" : undefined}>
      <span className="setup-mark" aria-hidden="true">
        {state === "done" ? <CircleCheck className="i" /> : number}
      </span>
      <div className="setup-body">
        <h3>
          {title}
          {state === "done" && <span className="sr-only">, done</span>}
        </h3>
        {children}
      </div>
    </li>
  );
}

function TxLink({ hash, children }: { hash: string; children: ReactNode }): ReactNode {
  return (
    <a className="link" href={stellarExpert("tx", hash)} target="_blank" rel="noreferrer">
      {children} {short(hash, 6, 4)}
      <ExternalLink className="i" aria-hidden="true" />
    </a>
  );
}

/** The starter XLM's progress under the account step. A refusal is a note, not an error: the fund page gives the address to fund it from a wallet. */
function StarterLine({ starter, error }: { starter: StarterStatus | null; error: string | null }): ReactNode {
  if (error) return <p className="setup-note">{error.charAt(0).toUpperCase() + error.slice(1)}. Your vault page shows the address to fund it from.</p>;
  if (!starter?.sent)
    return (
      <p className="setup-note">
        <LoaderCircle className="i spin" aria-hidden="true" />
        Asking Veltrin for your starter testnet XLM
      </p>
    );
  const { tx, landed } = starter.sent;
  return (
    <p className="setup-note">
      {landed ? `Veltrin sent your account ${starter.amount} testnet XLM to start.` : `Veltrin is sending your account ${starter.amount} testnet XLM.`} {tx && <TxLink hash={tx}>Sent in</TxLink>}
    </p>
  );
}

const PLAN = ["Your device makes a passkey, and Veltrin creates the account it signs for.", "You sign once to create your vault.", "You sign once more to add a recovery key, and save it."];

/** The card before the first signature. */
export function StartCard({ ready, refusal, onBegin }: { ready: boolean; refusal: string | null; onBegin: () => void }): ReactNode {
  return (
    <section className="entry-choice entry-choice-main entry-choice-plan">
      <span className="entry-icon">
        <KeyRound className="i" aria-hidden="true" />
      </span>
      <h2>Start with a passkey</h2>
      <p>Face ID, Touch ID or your screen lock signs for you. No wallet app and no seed phrase. Veltrin's fee relay pays the testnet network fees.</p>
      <div className="entry-tags">
        <StellarTag label="Stellar testnet" />
      </div>
      <button type="button" className="btn btn-signal btn-lg" onClick={onBegin} disabled={!ready || refusal !== null}>
        {ready ? <KeyRound className="i" aria-hidden="true" /> : <LoaderCircle className="i spin" aria-hidden="true" />}
        Create your passkey
      </button>
      {refusal && <InlineError>{refusal}</InlineError>}
      <Link className="link-quiet entry-sub" to="/recover">
        Already made one? Sign in
        <ChevronRight className="i" aria-hidden="true" />
      </Link>
      <ol className="entry-plan" aria-label="What happens next">
        {PLAN.map((line, index) => (
          <li key={line}>
            <span aria-hidden="true">{index + 1}</span>
            {line}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A signing button's words: getting the call ready, signing, or what a tap does. */
function Working({ busy, preparing = false, label, idle }: { busy: boolean; preparing?: boolean; label: string; idle: string }): ReactNode {
  if (!preparing && !busy) return idle;
  return (
    <>
      <LoaderCircle className="i spin" aria-hidden="true" />
      {preparing ? "Getting it ready" : label}
    </>
  );
}

export function AccountStep({ stage, owner, accountTx, starter, starterError, busy, ready, begin }: PasskeySetupState): ReactNode {
  return (
    <Step number={1} title="Make your passkey and account" state={stateOf("account", stage)}>
      {owner && accountTx ? (
        <>
          <p>
            Account{" "}
            <a className="link" href={stellarExpert("contract", owner.account)} target="_blank" rel="noreferrer">
              {short(owner.account)}
            </a>{" "}
            signs with this passkey. <TxLink hash={accountTx}>Created in</TxLink>
          </p>
          <StarterLine starter={starter} error={starterError} />
        </>
      ) : (
        <>
          <p>Your device makes a passkey, and Veltrin creates the smart account it signs for on Stellar testnet.</p>
          {stage === "account" && (
            <div className="form-actions">
              <button type="button" className="btn btn-signal" onClick={begin} disabled={busy || !ready}>
                <Working busy={busy} label="Making your account" idle="Try again" />
              </button>
            </div>
          )}
        </>
      )}
    </Step>
  );
}

export function VaultStep({ stage, vault, vaultTx, vaultReady, owner, busy, preparing, error, createVault, rebuildVault }: PasskeySetupState): ReactNode {
  return (
    <Step number={2} title="Create your vault" state={stateOf("vault", stage)}>
      {vaultTx || (vault && stateOf("vault", stage) === "done") ? (
        <p>
          Vault {vault && short(vault)} belongs to your account. {vaultTx && <TxLink hash={vaultTx}>Created in</TxLink>}
        </p>
      ) : (
        <>
          <p>The vault holds what you pay from and what you get paid. Its address follows from your account, so it's always the same vault.</p>
          {stage === "vault" && (
            <div className="form-actions">
              <button type="button" className="btn btn-signal" onClick={createVault} disabled={busy || !vaultReady}>
                <Working busy={busy} preparing={preparing} label="Creating your vault" idle="Sign to create your vault" />
              </button>
              {!preparing && !vaultReady && error && owner && (
                <button type="button" className="btn btn-quiet" onClick={rebuildVault}>
                  Build it again
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Step>
  );
}

export function RecoveryStep({ stage, recovery, recoveryReady, owner, busy, preparing, error, addRecovery, rebuildRecovery }: PasskeySetupState): ReactNode {
  return (
    <Step number={3} title="Save a recovery key" state={stateOf("recovery", stage)}>
      {recovery ? (
        <p>Your account has a recovery key. If you lose this device, it adds a passkey on a new one at veltrin.xyz/recover, and that passkey signs alone.</p>
      ) : (
        <>
          <p>A key made in this browser that controls your account, so you can add a passkey on a new device if you lose this one. It's shown once, and Veltrin keeps no copy.</p>
          {stage === "recovery" && (
            <div className="form-actions">
              <button type="button" className="btn btn-signal" onClick={addRecovery} disabled={busy || !recoveryReady}>
                <Working busy={busy} preparing={preparing} label="Adding your recovery key" idle="Sign to add a recovery key" />
              </button>
              {!preparing && !recoveryReady && error && owner && (
                <button type="button" className="btn btn-quiet" onClick={rebuildRecovery}>
                  Build it again
                </button>
              )}
              <Link className="link-quiet" to="/app/fund">
                Skip for now
              </Link>
            </div>
          )}
        </>
      )}
    </Step>
  );
}

/** The recovery key, shown once, with the vault behind a tick that it's saved. */
export function SaveKey({ recovery }: { recovery: RecoveryKey }): ReactNode {
  const navigate = useNavigate();
  const [saved, setSaved] = useState(false);
  return (
    <div className="setup-save">
      <h3>
        <LifeBuoy className="i" aria-hidden="true" />
        Your recovery key
      </h3>
      <RecoveryKeyPanel recovery={recovery} />
      <label className="setup-check">
        <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
        <span>I saved my recovery key somewhere only I can reach.</span>
      </label>
      <div className="form-actions">
        <button type="button" className="btn btn-signal btn-lg" disabled={!saved} onClick={() => navigate("/app/fund")}>
          <Vault className="i" aria-hidden="true" />
          Open your vault
        </button>
      </div>
    </div>
  );
}
