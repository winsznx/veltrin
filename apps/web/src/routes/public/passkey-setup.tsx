import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, CircleCheck, ExternalLink, Fuel, KeyRound, LifeBuoy, LoaderCircle, SearchCheck, Vault } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { api, ApiError, type ForSigners, type StarterStatus } from "../../lib/api.ts";
import { short } from "../../lib/format.ts";
import type { PasskeyOwner, PreparedCall } from "../../lib/passkey.ts";
import { usePasskeyModule } from "../../lib/passkey-module.ts";
import type { RecoveryKey } from "../../lib/recovery-key.ts";
import { useSession } from "../../lib/session.tsx";
import { StellarTag } from "../../ui/brand.tsx";
import { stellarExpert } from "../../ui/copy.tsx";
import { RecoveryKeyPanel } from "../../ui/recovery-key-panel.tsx";
import { InlineError } from "../../ui/states.tsx";
import "../../styles/passkey.css";

type Stage = "idle" | "account" | "vault" | "recovery" | "save";
type StepState = "done" | "current" | "waiting";

const ORDER: Stage[] = ["account", "vault", "recovery", "save"];
const stateOf = (step: Stage, stage: Stage): StepState => (ORDER.indexOf(step) < ORDER.indexOf(stage) ? "done" : step === stage ? "current" : "waiting");
const messageOf = (caught: unknown): string => (caught instanceof Error ? caught.message : String(caught));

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

/** What the owner can rely on while the three signatures run, beside the steps. */
export function SetupFacts(): ReactNode {
  return (
    <aside className="entry-choice setup-facts" aria-labelledby="setup-facts">
      <h2 id="setup-facts">Before you sign</h2>
      <ul>
        <li>
          <KeyRound className="i" aria-hidden="true" />
          <span>Your passkey stays on this device, or in the passkey manager it syncs with. Veltrin only gets its public key and signatures.</span>
        </li>
        <li>
          <Fuel className="i" aria-hidden="true" />
          <span>Veltrin's fee relay pays each network fee. It only sends calls that create or act on a Veltrin account or vault, and it can't sign for you.</span>
        </li>
        <li>
          <SearchCheck className="i" aria-hidden="true" />
          <span>Each step links to its transaction on stellar.expert, so you can check what you signed.</span>
        </li>
      </ul>
    </aside>
  );
}

/**
 * Getting started with a passkey, in three signatures: the passkey and its smart account, the vault,
 * then a recovery key shown once. Each step's call is built before its button turns on, so the tap
 * opens the passkey prompt at once, as Safari needs. Veltrin's fee relay sends every call.
 */
export function PasskeySetup({ onStart }: { onStart: () => void }): ReactNode {
  const passkeys = usePasskeyModule();
  const { connectPasskey } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [stage, setStage] = useState<Stage>("idle");
  const [busy, setBusy] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Asked before the tap, since Safari opens a passkey prompt only straight from one.
  const room = useQuery({ queryKey: ["new-account"], queryFn: () => api.get<{ sponsored: boolean; reason: string | null }>("/relay/new-account"), staleTime: 60_000, retry: false });
  const refusal = room.data?.sponsored === false ? (room.data.reason ?? "Veltrin can't pay for a new account right now. Try again later.") : null;
  const [owner, setOwner] = useState<PasskeyOwner | null>(null);
  const [accountTx, setAccountTx] = useState<string | null>(null);
  const [vault, setVault] = useState<string | null>(null);
  const [vaultTx, setVaultTx] = useState<string | null>(null);
  const [call, setCall] = useState<PreparedCall | null>(null);
  const [keyCall, setKeyCall] = useState<(PreparedCall & { recovery: RecoveryKey }) | null>(null);
  const [sentKey, setSentKey] = useState<RecoveryKey | null>(null);
  const [recovery, setRecovery] = useState<RecoveryKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [starter, setStarter] = useState<StarterStatus | null>(null);
  const [starterError, setStarterError] = useState<string | null>(null);

  const fail = (caught: unknown): void => {
    setBusy(false);
    setError(messageOf(caught));
  };

  const prepareVault = async (who: PasskeyOwner): Promise<void> => {
    if (!passkeys) return;
    setCall(null);
    setPreparing(true);
    try {
      const built = await api.post<ForSigners & { vault: string }>(`/accounts/${who.account}/vault`);
      setVault(built.vault);
      setCall(await passkeys.prepareCall(who, built, [{ kind: "deploy_vault" }]));
    } catch (caught) {
      // A 409 can mean the last try landed after all: the chain then shows the vault.
      const found = caught instanceof ApiError && caught.status === 409 ? await api.get<{ vault: string; deployed: boolean }>(`/accounts/${who.account}/vault`).catch(() => null) : null;
      if (found?.deployed) {
        setVault(found.vault);
        setPreparing(false);
        return toRecovery(who);
      }
      setError(messageOf(caught));
    }
    setPreparing(false);
  };

  const toRecovery = async (who: PasskeyOwner): Promise<void> => {
    setStage("recovery");
    await client.invalidateQueries({ queryKey: ["account-vault"] });
    await prepareRecovery(who);
  };

  /** `sent` is the key of a try that may have landed: if the chain shows it, it's the account's key, and it's shown. */
  const prepareRecovery = async (who: PasskeyOwner, sent: RecoveryKey | null = sentKey): Promise<void> => {
    if (!passkeys) return;
    setKeyCall(null);
    setPreparing(true);
    try {
      setKeyCall(await passkeys.prepareRecoveryKey(who));
    } catch (caught) {
      const landed = caught instanceof ApiError && caught.status === 409 && sent !== null ? await passkeys.holdsRecoveryKey(sent).catch(() => false) : false;
      if (landed && sent) {
        setRecovery(sent);
        setStage("save");
      } else {
        setError(messageOf(caught));
      }
    }
    setPreparing(false);
  };

  /** Asks Veltrin for the account's starter XLM. It needs no signature, so it runs beside the vault step. */
  const askForStarter = (account: string): void => {
    setStarterError(null);
    api.post<StarterStatus>(`/accounts/${account}/starter`).then(
      (answer) => {
        setStarter(answer);
        client.setQueryData(["starter", account], answer);
      },
      (caught: unknown) => setStarterError(messageOf(caught)),
    );
  };

  const begin = (): void => {
    if (!passkeys) return;
    onStart();
    setStage("account");
    setBusy(true);
    setError(null);
    passkeys.createAccount().then(
      (made) => {
        const who = { account: made.account, passkey: made.passkey };
        connectPasskey(who);
        setOwner(who);
        setAccountTx(made.hash);
        setBusy(false);
        setStage("vault");
        askForStarter(who.account);
        void prepareVault(who);
      },
      fail,
    );
  };

  const createVault = (): void => {
    if (!passkeys || !owner || !call) return;
    setBusy(true);
    setError(null);
    passkeys.sendCall(call).then(
      (sent) => {
        setVaultTx(sent.hash);
        setBusy(false);
        void toRecovery(owner);
      },
      (caught: unknown) => {
        fail(caught);
        void prepareVault(owner);
      },
    );
  };

  const addRecovery = (): void => {
    if (!passkeys || !owner || !keyCall) return;
    setBusy(true);
    setError(null);
    setSentKey(keyCall.recovery);
    passkeys.sendCall(keyCall).then(
      () => {
        setRecovery(keyCall.recovery);
        setBusy(false);
        setStage("save");
      },
      (caught: unknown) => {
        fail(caught);
        void prepareRecovery(owner, keyCall.recovery);
      },
    );
  };

  if (stage === "idle")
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
        <button type="button" className="btn btn-signal btn-lg" onClick={begin} disabled={!passkeys || room.isPending || refusal !== null}>
          {passkeys && !room.isPending ? <KeyRound className="i" aria-hidden="true" /> : <LoaderCircle className="i spin" aria-hidden="true" />}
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

  const working = (label: string, idle: string): ReactNode =>
    busy ? (
      <>
        <LoaderCircle className="i spin" aria-hidden="true" />
        {label}
      </>
    ) : (
      idle
    );

  return (
    <section className="card card-pad setup" aria-labelledby="setup-title">
      <div className="setup-head">
        <h2 id="setup-title">Start with a passkey</h2>
        <p>Three signatures, one tap each. Veltrin's fee relay sends each one and pays its network fee.</p>
      </div>
      <ol className="setup-steps">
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
                  <button type="button" className="btn btn-signal" onClick={begin} disabled={busy || !passkeys}>
                    {working("Making your account", "Try again")}
                  </button>
                </div>
              )}
            </>
          )}
        </Step>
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
                  <button type="button" className="btn btn-signal" onClick={createVault} disabled={busy || !call}>
                    {preparing ? (
                      <>
                        <LoaderCircle className="i spin" aria-hidden="true" />
                        Getting it ready
                      </>
                    ) : (
                      working("Creating your vault", "Sign to create your vault")
                    )}
                  </button>
                  {!preparing && !call && error && owner && (
                    <button type="button" className="btn btn-quiet" onClick={() => void prepareVault(owner)}>
                      Build it again
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </Step>
        <Step number={3} title="Save a recovery key" state={stateOf("recovery", stage)}>
          {recovery ? (
            <p>Your account has a recovery key. If you lose this device, it adds a passkey on a new one at veltrin.xyz/recover, and that passkey signs alone.</p>
          ) : (
            <>
              <p>A key made in this browser that controls your account, so you can add a passkey on a new device if you lose this one. It's shown once, and Veltrin keeps no copy.</p>
              {stage === "recovery" && (
                <div className="form-actions">
                  <button type="button" className="btn btn-signal" onClick={addRecovery} disabled={busy || !keyCall}>
                    {preparing ? (
                      <>
                        <LoaderCircle className="i spin" aria-hidden="true" />
                        Getting it ready
                      </>
                    ) : (
                      working("Adding your recovery key", "Sign to add a recovery key")
                    )}
                  </button>
                  {!preparing && !keyCall && error && owner && (
                    <button type="button" className="btn btn-quiet" onClick={() => void prepareRecovery(owner)}>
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
      </ol>
      <div className="setup-live" aria-live="polite">
        {error && <InlineError>{error}</InlineError>}
      </div>
      {stage === "save" && recovery && (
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
      )}
    </section>
  );
}
