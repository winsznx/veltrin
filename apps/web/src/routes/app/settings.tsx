import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Eye, KeyRound, LifeBuoy, LoaderCircle, LogOut, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api, type AccountRule, type AccountRules } from "../../lib/api.ts";
import { short } from "../../lib/format.ts";
import type { PasskeyOwner, PreparedCall } from "../../lib/passkey.ts";
import { usePasskeyModule } from "../../lib/passkey-module.ts";
import type { RecoveryKey } from "../../lib/recovery-key.ts";
import { useSession } from "../../lib/session.tsx";
import { Logo } from "../../ui/brand.tsx";
import { CopyButton, stellarExpert } from "../../ui/copy.tsx";
import { Pill } from "../../ui/status.tsx";
import { ThemeChoice } from "../../ui/theme-choice.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";
import { WalletMark } from "../../ui/wallet-mark.tsx";
import { RecoveryKeyPanel } from "../../ui/recovery-key-panel.tsx";
import { ErrorState, InlineError, Skeleton } from "../../ui/states.tsx";
import "../../styles/manage.css";
import "../../styles/passkey.css";

function Row({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }): ReactNode {
  return (
    <div className="set-row">
      <div className="set-text">
        <h3>{title}</h3>
        {children}
      </div>
      {aside && <div className="set-aside">{aside}</div>}
    </div>
  );
}

function WalletRows(): ReactNode {
  const { viewer, disconnect } = useSession();
  const [picker, setPicker] = useState(false);
  if (viewer.kind === "owner")
    return (
      <Row
        title={viewer.wallet.name}
        aside={
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void disconnect()}>
            <LogOut className="i" aria-hidden="true" />
            Disconnect
          </button>
        }
      >
        <p className="set-account">
          <WalletMark wallet={viewer.wallet} size={20} />
          <code>{viewer.account}</code>
          <CopyButton value={viewer.account} label="Copy account address" />
        </p>
      </Row>
    );
  return (
    <>
      <Row
        title={viewer.kind === "demo" ? "Watching the demo vault" : "No wallet connected"}
        aside={
          <div className="set-buttons">
            {viewer.kind === "demo" && (
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => void disconnect()}>
                Stop watching
              </button>
            )}
            <button type="button" className="btn btn-signal btn-sm" onClick={() => setPicker(true)}>
              <WalletIcon className="i" aria-hidden="true" />
              Connect wallet
            </button>
          </div>
        }
      >
        <p>{viewer.kind === "demo" ? "You can see everything and sign nothing. Connect your own wallet to run your own vault." : "Connect a Stellar wallet to create and run your vault."}</p>
      </Row>
      <WalletPicker open={picker} onClose={() => setPicker(false)} next="/app/settings" />
    </>
  );
}

function Appearance(): ReactNode {
  return (
    <Row title="Appearance" aside={null}>
      <p>Light and dark are each tuned on their own. System follows your device.</p>
      <ThemeChoice className="set-theme" />
    </Row>
  );
}

const messageOf = (caught: unknown): string => (caught instanceof Error ? caught.message : String(caught));

/** Whether a key whose call failed is on the account after all: "unknown" if the chain can't be read now. */
type Landing = "added" | "unknown";

/**
 * Adds a recovery key to a passkey account: built first, then signed from a tap, then shown to save.
 * A key whose call was sent stays on screen whatever the network answered, since it may be on the
 * account and this is its only copy. With `replacing`, the old key's rule comes off once the new one is saved.
 */
function RecoveryKeySetup({ owner, replacing, onStart, onDone }: { owner: PasskeyOwner; replacing: number | null; onStart: () => void; onDone: () => void }): ReactNode {
  const passkeys = usePasskeyModule();
  const [call, setCall] = useState<(PreparedCall & { recovery: RecoveryKey }) | null>(null);
  const [shown, setShown] = useState<{ recovery: RecoveryKey; landing: Landing } | null>(null);
  const [saved, setSaved] = useState(false);
  const [removal, setRemoval] = useState<PreparedCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (step: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (caught) {
      setError(messageOf(caught));
    }
    setBusy(false);
  };

  const prepare = (): Promise<void> => {
    onStart();
    return run(async () => setCall((await passkeys?.prepareRecoveryKey(owner, replacing !== null)) ?? null));
  };

  /** After a failed send: the key is shown if it's on the account or if nobody can tell yet, and dropped only once the chain shows it isn't. */
  const settle = async (recovery: RecoveryKey, failure: string): Promise<void> => {
    if (!passkeys) return;
    const held = await passkeys.holdsRecoveryKey(recovery).catch(() => null);
    if (held === false && /nothing was signed|nothing changed/i.test(failure)) return setCall(null);
    setShown({ recovery, landing: held ? "added" : "unknown" });
  };

  const sign = (): void => {
    if (!passkeys || !call) return;
    setBusy(true);
    setError(null);
    passkeys.sendCall(call).then(
      () => {
        setShown({ recovery: call.recovery, landing: "added" });
        setBusy(false);
      },
      async (caught: unknown) => {
        const failure = messageOf(caught);
        await settle(call.recovery, failure);
        setError(failure);
        setBusy(false);
      },
    );
  };

  const checkAgain = (): Promise<void> =>
    run(async () => {
      if (!passkeys || !shown) return;
      if (!(await passkeys.holdsRecoveryKey(shown.recovery))) throw new Error("The account doesn't show this key yet. Keep it, and check again in a minute.");
      setShown({ ...shown, landing: "added" });
    });

  const afterSaving = (): Promise<void> =>
    run(async () => {
      if (replacing === null) return onDone();
      setSaved(true);
      setRemoval((await passkeys?.prepareRuleRemoval(owner, replacing)) ?? null);
    });

  const removeOld = (): void => {
    if (!passkeys || !removal) return;
    setBusy(true);
    setError(null);
    passkeys.sendCall(removal).then(onDone, (caught: unknown) => {
      setRemoval(null);
      setBusy(false);
      setError(messageOf(caught));
    });
  };

  const live = <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>;
  const icon = (idle: ReactNode): ReactNode => (busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : idle);

  if (shown)
    return (
      <div className="set-recovery">
        <RecoveryKeyPanel recovery={shown.recovery} />
        {shown.landing === "unknown" && <p className="hint">Veltrin couldn't tell yet whether this key was added. Save it anyway: if it was, this is its only copy.</p>}
        <div className="form-actions">
          {shown.landing === "unknown" ? (
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void checkAgain()} disabled={busy}>
              {icon(null)}
              Check whether it was added
            </button>
          ) : removal ? (
            <button type="button" className="btn btn-signal btn-sm" onClick={removeOld} disabled={busy}>
              {icon(<KeyRound className="i" aria-hidden="true" />)}
              Sign to remove the old key
            </button>
          ) : (
            <button type="button" className="btn btn-signal btn-sm" onClick={() => void afterSaving()} disabled={busy}>
              {icon(null)}
              {saved ? "Get the removal ready again" : "I saved it"}
            </button>
          )}
        </div>
        {live}
      </div>
    );
  return (
    <div className="set-recovery">
      <div className="form-actions">
        {call ? (
          <button type="button" className="btn btn-signal btn-sm" onClick={sign} disabled={busy}>
            {icon(<KeyRound className="i" aria-hidden="true" />)}
            {busy ? "Adding your recovery key" : "Sign to add it"}
          </button>
        ) : (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void prepare()} disabled={busy || !passkeys}>
            {icon(<LifeBuoy className="i" aria-hidden="true" />)}
            {replacing === null ? "Add a recovery key" : "Replace it with a new one"}
          </button>
        )}
      </div>
      {live}
    </div>
  );
}

/** Takes one rule off the account: built on the first tap, then signed from the second, as Safari needs. */
function RemoveRule({ owner, ruleId, label, onDone }: { owner: PasskeyOwner; ruleId: number; label: string; onDone: () => void }): ReactNode {
  const passkeys = usePasskeyModule();
  const [call, setCall] = useState<PreparedCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const failed = (caught: unknown): void => {
    setCall(null);
    setBusy(false);
    setError(messageOf(caught));
  };
  const press = (): void => {
    if (!passkeys) return;
    setBusy(true);
    setError(null);
    if (call) {
      passkeys.sendCall(call).then(onDone, failed);
      return;
    }
    passkeys.prepareRuleRemoval(owner, ruleId).then((built) => {
      setCall(built);
      setBusy(false);
    }, failed);
  };

  return (
    <>
      <button type="button" className={call ? "btn btn-signal btn-sm" : "btn btn-quiet btn-sm"} onClick={press} disabled={busy || !passkeys}>
        {busy && <LoaderCircle className="i spin" aria-hidden="true" />}
        {call ? "Sign to remove it" : label}
      </button>
      <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>
    </>
  );
}

const passkeysOf = ({ context, signers }: AccountRule) => (context.kind === "default" ? signers.flatMap((signer) => (signer.kind === "passkey" ? [signer.credentialId] : [])) : []);

interface HeldKey {
  /** The account rule the key signs under. */
  id: number;
  publicKey: string;
}

/** Who can sign for a passkey account, as the chain holds it: its passkeys and its recovery key. */
function AccountRecovery({ owner }: { owner: PasskeyOwner }): ReactNode {
  const client = useQueryClient();
  const rules = useQuery({ queryKey: ["account-rules", owner.account], queryFn: () => api.get<AccountRules>(`/accounts/${owner.account}/rules`), staleTime: 30_000 });
  // The keys the account had when the owner started on a new one. A refetch partway would list both and take the new one's only copy off the screen.
  const [pinned, setPinned] = useState<HeldKey[] | null>(null);
  if (rules.isError && !rules.data) return <ErrorState title="Your account's signers didn't load" error={rules.error} retry={() => void rules.refetch()} />;
  if (!rules.data) return <Skeleton width="100%" height={88} radius={12} />;
  const refresh = (): void => {
    setPinned(null);
    void client.invalidateQueries({ queryKey: ["account-rules", owner.account] });
  };
  const held = rules.data.rules.flatMap((rule) => passkeysOf(rule).map((credentialId) => ({ credentialId, rule: rule.id, shared: rule.signers.length > 1 })));
  const live = rules.data.rules.flatMap(({ id, context, signers }): HeldKey[] =>
    context.kind === "call" && context.contract === owner.account ? signers.flatMap((signer) => (signer.kind === "ed25519" ? [{ id, publicKey: signer.publicKey }] : [])) : [],
  );
  const recoveryKeys = pinned ?? live;
  const [recovery, ...extra] = recoveryKeys;
  return (
    <>
      <Row title="Passkeys">
        <p>
          {held.length === 1 ? "One passkey signs for this account" : `${held.length} passkeys can sign for this account`}, read from its rules on chain. Each signs alone. Sign in on another device at veltrin.xyz/recover.
        </p>
        {held.some(({ shared }) => shared) && (
          <p>
            Some of them share a rule, so the account needs those to sign together. <Link className="link" to="/recover">Use your recovery key</Link> to let each sign alone.
          </p>
        )}
      </Row>
      {held.length > 1 &&
        held.map(({ credentialId, rule, shared }) => {
          const here = credentialId === owner.passkey.credentialId;
          return (
            <Row
              key={`${rule}:${credentialId}`}
              title={`Passkey ${short(credentialId)}`}
              aside={here ? <Pill tone="done">Signed in with it</Pill> : shared ? null : <RemoveRule owner={owner} ruleId={rule} label="Remove" onDone={refresh} />}
            >
              <p>{here ? "The one you're using now. To remove it, sign in with another." : "Remove it if you lost the device it's on. It can't sign for this account after that."}</p>
            </Row>
          );
        })}
      <Row title={recovery ? "Recovery key" : "No recovery key yet"}>
        {recovery ? (
          <p>
            Key {short(recovery.publicKey)} controls the account itself: it can add a passkey on a new device, change who signs, and through the account move what your vault holds. Only the text you saved has its secret. Replace it if that text was lost or someone else saw it.
          </p>
        ) : (
          <p>Without one, losing every device with your passkey locks the account. A recovery key is made in this browser and shown once.</p>
        )}
        {extra.length === 0 && <RecoveryKeySetup key={recovery?.publicKey ?? "none"} owner={owner} replacing={recovery?.id ?? null} onStart={() => setPinned(recoveryKeys)} onDone={refresh} />}
        {pinned === null && extra.length === 0 && recovery && <RemoveRule owner={owner} ruleId={recovery.id} label="Remove it" onDone={refresh} />}
      </Row>
      {extra.length > 0 &&
        recoveryKeys.map(({ id, publicKey }) => (
          <Row key={id} title={`Recovery key ${short(publicKey)}`} aside={<RemoveRule owner={owner} ruleId={id} label="Remove" onDone={refresh} />}>
            <p>Your account has more than one recovery key. Keep the one whose text you saved, and remove the other.</p>
          </Row>
        ))}
    </>
  );
}

export function SettingsPage(): ReactNode {
  const { viewer, vault } = useSession();
  return (
    <div className="manage settings">
      <section className="page-head">
        <div>
          <h1>Settings.</h1>
          <p>Your wallet, your vault and how Veltrin looks on this device.</p>
        </div>
      </section>
      <section className="card set-card" aria-labelledby="set-wallet">
        <h2 id="set-wallet">{viewer.kind === "owner" && viewer.passkey ? "Account" : "Wallet"}</h2>
        <WalletRows />
      </section>
      {viewer.kind === "owner" && viewer.passkey && (
        <section className="card set-card" aria-labelledby="set-recovery">
          <h2 id="set-recovery">Account recovery</h2>
          <AccountRecovery owner={{ account: viewer.account, passkey: viewer.passkey }} />
        </section>
      )}
      <section className="card set-card" aria-labelledby="set-vault">
        <h2 id="set-vault">Vault</h2>
        {vault ? (
          <Row
            title={viewer.kind === "demo" ? "Demo vault" : "Your vault"}
            aside={
              <a className="btn btn-quiet btn-sm" href={stellarExpert("contract", vault)} target="_blank" rel="noreferrer">
                stellar.expert
                <ExternalLink className="i" aria-hidden="true" />
              </a>
            }
          >
            <p className="set-account">
              <Logo name="stellar" size={18} decorative />
              <code>{vault}</code>
              <CopyButton value={vault} label="Copy vault address" />
            </p>
          </Row>
        ) : (
          <Row
            title="No vault yet"
            aside={
              viewer.kind === "owner" ? (
                <Link className="btn btn-signal btn-sm" to="/app/vault/new">
                  Create your vault
                </Link>
              ) : null
            }
          >
            <p>{viewer.kind === "owner" ? `Account ${short(viewer.account)} hasn't created its vault yet.` : "Connect a wallet to see its vault."}</p>
          </Row>
        )}
        <Row title="Network" aside={<Pill tone="split">Testnet only</Pill>}>
          <p>Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. Mainnet is off, and no setting here turns it on.</p>
        </Row>
      </section>
      <section className="card set-card" aria-labelledby="set-look">
        <h2 id="set-look">Display</h2>
        <Appearance />
      </section>
      <section className="card set-card" aria-labelledby="set-privacy">
        <h2 id="set-privacy">Privacy and data</h2>
        <Row title="Receipts are public">
          <p>Anyone who knows your vault's address can list its receipts, invoices and schedules, titles and notes included, and the address is public on chain.</p>
        </Row>
        <Row title="What can't be deleted">
          <p>Payments, deposits and your vault live on Stellar and Base. No one can delete them, Veltrin included. Invoice titles and amounts are kept on Veltrin's server to show the invoice.</p>
        </Row>
        <Row title="This device" aside={viewer.kind === "demo" ? <Pill tone="split" icon={Eye}>Watch-only</Pill> : null}>
          <p>Veltrin remembers which wallet you connected and your theme in this browser. Disconnecting forgets the wallet here. Your vault and anything already sent stay as they are, and payments on their way keep settling.</p>
        </Row>
      </section>
    </div>
  );
}
