import { ChevronRight, CircleCheck, KeyRound, LifeBuoy, LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { short } from "../../lib/format.ts";
import type { PasskeyOwner } from "../../lib/passkey.ts";
import { usePasskeyModule } from "../../lib/passkey-module.ts";
import { readRecoveryText, type RecoveryKey } from "../../lib/recovery-key.ts";
import { useSession } from "../../lib/session.tsx";
import { InlineError } from "../../ui/states.tsx";
import "../../styles/entry.css";
import "../../styles/passkey.css";

const messageOf = (caught: unknown): string => (caught instanceof Error ? caught.message : String(caught));

function SignInWithPasskey({ onIn }: { onIn: (owner: PasskeyOwner) => void }): ReactNode {
  const passkeys = usePasskeyModule();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = (): void => {
    if (!passkeys) return;
    setBusy(true);
    setError(null);
    passkeys.signIn().then(onIn, (caught: unknown) => {
      setBusy(false);
      setError(messageOf(caught));
    });
  };

  return (
    <section className="entry-choice entry-choice-main entry-choice-plan">
      <span className="entry-icon">
        <KeyRound className="i" aria-hidden="true" />
      </span>
      <h2>Sign in with your passkey</h2>
      <p>Use the passkey you made at /start, on this device or one it syncs to through iCloud Keychain, Google Password Manager or another passkey manager.</p>
      <button type="button" className="btn btn-signal btn-lg" onClick={signIn} disabled={busy || !passkeys}>
        {busy || !passkeys ? <LoaderCircle className="i spin" aria-hidden="true" /> : <KeyRound className="i" aria-hidden="true" />}
        {busy ? "Waiting for your passkey" : "Sign in with passkey"}
      </button>
      <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>
      <Link className="link-quiet entry-sub" to="/start">
        No passkey yet? Start here
        <ChevronRight className="i" aria-hidden="true" />
      </Link>
      <p className="entry-foot">Lost every device that holds your passkey? Paste the recovery key you saved, and it adds a passkey made on this one.</p>
    </section>
  );
}

/**
 * The way back in after losing every passkey: the saved recovery key gives a passkey made on this
 * device a rule of its own on the account, so it signs alone. If the account's passkeys share a rule,
 * and so can't sign alone, the key separates them first. The key signs here, in the browser, and only
 * its signature goes to Veltrin's fee relay.
 */
function UseRecoveryKey({ onIn }: { onIn: (owner: PasskeyOwner) => void }): ReactNode {
  const passkeys = usePasskeyModule();
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<RecoveryKey | null>(null);
  const [shared, setShared] = useState(false);
  const [separated, setSeparated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const read = text.trim() === "" ? null : readRecoveryText(text);

  const check = async (): Promise<void> => {
    if (!passkeys || read === null || typeof read === "string") return;
    setBusy(true);
    setError(null);
    try {
      setShared((await passkeys.checkRecoveryKey(read)).shared);
      setSeparated(false);
      setChecked(read);
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(false);
  };

  const separate = async (): Promise<void> => {
    if (!passkeys || !checked) return;
    setBusy(true);
    setError(null);
    try {
      await passkeys.separatePasskeys(checked);
      setShared(false);
      setSeparated(true);
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(false);
  };

  const addPasskey = (): void => {
    if (!passkeys || !checked) return;
    setBusy(true);
    setError(null);
    passkeys.addPasskeyWithRecoveryKey(checked).then(onIn, (caught: unknown) => {
      setBusy(false);
      setError(messageOf(caught));
    });
  };

  return (
    <section className="entry-choice">
      <span className="entry-icon">
        <LifeBuoy className="i" aria-hidden="true" />
      </span>
      <h2>Use your recovery key</h2>
      {checked ? (
        <>
          <p className="recover-match">
            <CircleCheck className="i" aria-hidden="true" />
            <span>
              {shared
                ? `This key signs for account ${short(checked.account)}. Its passkeys share one rule, so the account needs all of them to sign together. This key can give each its own rule, so any one of them signs alone again.`
                : separated
                  ? `Each passkey on account ${short(checked.account)} signs alone again. If this device has one, sign in with it. If not, make one here and the key adds it.`
                  : `This key signs for account ${short(checked.account)}. Make a passkey on this device and the key adds it to the account. It signs alone, and any passkey you still have keeps working.`}
            </span>
          </p>
          <div className="form-actions">
            {shared ? (
              <button type="button" className="btn btn-signal" onClick={() => void separate()} disabled={busy}>
                {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : <LifeBuoy className="i" aria-hidden="true" />}
                {busy ? "Fixing your account" : "Let each passkey sign alone"}
              </button>
            ) : (
              <button type="button" className="btn btn-signal" onClick={addPasskey} disabled={busy}>
                {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : <KeyRound className="i" aria-hidden="true" />}
                {busy ? "Adding this device" : "Make a passkey on this device"}
              </button>
            )}
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                setChecked(null);
                setError(null);
              }}
              disabled={busy}
            >
              Use another key
            </button>
          </div>
        </>
      ) : (
        <form
          className="recover-form"
          onSubmit={(event) => {
            event.preventDefault();
            void check();
          }}
        >
          <p>Paste the text you saved when you made your account. It has your account's address and the recovery key.</p>
          <label className="sr-only" htmlFor="recovery-text">
            Your saved recovery key
          </label>
          <textarea
            id="recovery-text"
            className="input recovery-input"
            rows={4}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            placeholder={"Veltrin recovery key\nAccount: C…\nRecovery key: S…"}
            aria-describedby={typeof read === "string" ? "recovery-text-problem" : undefined}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
          />
          {typeof read === "string" && (
            <p id="recovery-text-problem" className="hint">
              {read}
            </p>
          )}
          <div className="form-actions">
            <button type="submit" className="btn btn-quiet" disabled={busy || !passkeys || read === null || typeof read === "string"}>
              {busy && <LoaderCircle className="i spin" aria-hidden="true" />}
              Check the key
            </button>
          </div>
        </form>
      )}
      <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>
      <p className="hint">The key signs in this browser. Only its signature is sent, and Veltrin keeps nothing.</p>
    </section>
  );
}

export function Recover(): ReactNode {
  const { connectPasskey } = useSession();
  const navigate = useNavigate();
  const signedIn = (owner: PasskeyOwner): void => {
    connectPasskey(owner);
    navigate("/app");
  };
  return (
    <div className="entry">
      <section className="public-head">
        <p className="label">Your account</p>
        <h1>Get back into your account.</h1>
        <p>Sign in with a passkey you already have, or use your recovery key to add one on this device. Either way your account and vault stay where they are on Stellar testnet.</p>
      </section>
      <div className="entry-choices">
        <SignInWithPasskey onIn={signedIn} />
        <UseRecoveryKey onIn={signedIn} />
      </div>
    </div>
  );
}
