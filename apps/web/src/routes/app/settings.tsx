import { ExternalLink, Eye, LogOut, Monitor, Moon, Sun, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { short } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";
import { setTheme, themePreference, type Theme } from "../../lib/theme.ts";
import { Logo } from "../../ui/brand.tsx";
import { CopyButton, stellarExpert } from "../../ui/copy.tsx";
import { Pill } from "../../ui/status.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";
import "../../styles/manage.css";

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
          <img src={viewer.wallet.icon} alt="" width={20} height={20} />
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

const THEMES: { value: Theme | "system"; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function Appearance(): ReactNode {
  const [choice, setChoice] = useState(themePreference);
  return (
    <Row title="Appearance" aside={null}>
      <p>Light and dark are each tuned on their own. System follows your device.</p>
      <div className="segmented set-theme" role="radiogroup" aria-label="Theme">
        {THEMES.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={choice === value}
            onClick={() => {
              setTheme(value);
              setChoice(value);
            }}
          >
            <Icon className="i" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </Row>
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
        <h2 id="set-wallet">Wallet</h2>
        <WalletRows />
      </section>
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
