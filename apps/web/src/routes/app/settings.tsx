import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Eye, KeyRound, LifeBuoy, LoaderCircle, LogOut, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { api, type AccountRules } from "../../lib/api.ts";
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

/** Adds a recovery key to a passkey account that has none: built first, then signed from a tap, then shown once. */
function AddRecoveryKey({ owner, onAdded }: { owner: PasskeyOwner; onAdded: () => void }): ReactNode {
  const passkeys = usePasskeyModule();
  const [call, setCall] = useState<(PreparedCall & { recovery: RecoveryKey }) | null>(null);
  const [shown, setShown] = useState<RecoveryKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prepare = async (): Promise<void> => {
    if (!passkeys) return;
    setBusy(true);
    setError(null);
    try {
      setCall(await passkeys.prepareRecoveryKey(owner));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
    setBusy(false);
  };

  const sign = (): void => {
    if (!passkeys || !call) return;
    setBusy(true);
    setError(null);
    passkeys.sendCall(call).then(
      () => {
        setShown(call.recovery);
        setBusy(false);
      },
      (caught: unknown) => {
        setCall(null);
        setBusy(false);
        setError(caught instanceof Error ? caught.message : String(caught));
      },
    );
  };

  if (shown)
    return (
      <div className="set-recovery">
        <RecoveryKeyPanel recovery={shown} />
        <div className="form-actions">
          <button type="button" className="btn btn-signal btn-sm" onClick={onAdded}>
            I saved it
          </button>
        </div>
      </div>
    );
  return (
    <div className="set-recovery">
      <div className="form-actions">
        {call ? (
          <button type="button" className="btn btn-signal btn-sm" onClick={sign} disabled={busy}>
            {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : <KeyRound className="i" aria-hidden="true" />}
            {busy ? "Adding your recovery key" : "Sign to add it"}
          </button>
        ) : (
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void prepare()} disabled={busy || !passkeys}>
            {busy ? <LoaderCircle className="i spin" aria-hidden="true" /> : <LifeBuoy className="i" aria-hidden="true" />}
            Add a recovery key
          </button>
        )}
      </div>
      <div aria-live="polite">{error && <InlineError>{error}</InlineError>}</div>
    </div>
  );
}

/** Who can sign for a passkey account, as the chain holds it: its passkeys and its recovery key. */
function AccountRecovery({ owner }: { owner: PasskeyOwner }): ReactNode {
  const client = useQueryClient();
  const rules = useQuery({ queryKey: ["account-rules", owner.account], queryFn: () => api.get<AccountRules>(`/accounts/${owner.account}/rules`), staleTime: 30_000 });
  if (rules.isError) return <ErrorState title="Your account's signers didn't load" error={rules.error} retry={() => void rules.refetch()} />;
  if (!rules.data) return <Skeleton width="100%" height={88} radius={12} />;
  const passkeys = rules.data.rules.find(({ id }) => id === 0)?.signers.filter((signer) => signer.kind === "passkey").length ?? 0;
  const recovery = rules.data.rules
    .filter(({ context }) => context.kind === "call" && context.contract === owner.account)
    .flatMap(({ signers }) => signers)
    .find((signer) => signer.kind === "ed25519");
  return (
    <>
      <Row title="Passkeys">
        <p>
          {passkeys === 1 ? "One passkey signs for this account" : `${passkeys} passkeys sign for this account`}, read from its first rule on chain. Sign in on another device at veltrin.xyz/recover.
        </p>
      </Row>
      <Row title={recovery ? "Recovery key" : "No recovery key yet"}>
        {recovery?.kind === "ed25519" ? (
          <p>
            Key {short(recovery.publicKey)} can change who signs for this account, which is how it adds a passkey on a new device. Only the text you saved has its secret.
          </p>
        ) : (
          <>
            <p>Without one, losing every device with your passkey locks the account. A recovery key is made in this browser and shown once.</p>
            <AddRecoveryKey owner={owner} onAdded={() => void client.invalidateQueries({ queryKey: ["account-rules", owner.account] })} />
          </>
        )}
      </Row>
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
        <Row title="Receipts are private by link">
          <p>Each receipt has a random ID and nothing lists them. Anyone you send the link to can open it, so share it only when you mean to.</p>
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
