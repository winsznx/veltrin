import { ChevronDown, CircleHelp, Eye, LogOut, Moon, QrCode, Settings, Sun, Wallet as WalletIcon } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { money, short } from "../lib/format.ts";
import { usePosition } from "../lib/queries.ts";
import { useSession, type Viewer } from "../lib/session.tsx";
import { setTheme, useTheme } from "../lib/theme.ts";
import { Logo } from "../ui/brand.tsx";
import { CopyButton } from "../ui/copy.tsx";
import { Skeleton } from "../ui/states.tsx";
import { Pill } from "../ui/status.tsx";
import { WalletMark } from "../ui/wallet-mark.tsx";
import { currentPlace } from "./places.ts";
import { useNetwork } from "./rail.tsx";
import { SearchButton, useShellDialogs } from "./shell-dialogs.tsx";

/** Where the page sits: its place, linked when the page is below it, then the page's own name. */
export function Crumb(): ReactNode {
  const { pathname } = useLocation();
  const { place, trail } = currentPlace(pathname);
  const [first, page] = trail;
  return (
    <div className="crumb">
      {place && first && page ? (
        <>
          <span className="crumb-part">
            <Link to={place.to}>{first}</Link>
            <span aria-hidden="true">/</span>
          </span>
          <b aria-current="page">{page}</b>
        </>
      ) : (
        first && <b aria-current="page">{first}</b>
      )}
    </div>
  );
}

/** The switch between light and dark: an icon button, or with `labelled` a row that says what it does. */
export function ThemeToggle({ className = "icon-btn", labelled = false }: { className?: string; labelled?: boolean }): ReactNode {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const action = `Switch to ${next} theme`;
  return (
    <button type="button" className={className} onClick={() => setTheme(next)} aria-label={labelled ? undefined : action} title={labelled ? undefined : action}>
      {theme === "dark" ? <Sun className="i" aria-hidden="true" /> : <Moon className="i" aria-hidden="true" />}
      {labelled && action}
    </button>
  );
}

export function NetworkChip(): ReactNode {
  const { tone, label } = useNetwork();
  return (
    <span className="net" title={`Stellar testnet: ${label}`}>
      <span className={`network-dot is-${tone}`} aria-hidden="true" />
      <Logo name="stellar" size={15} decorative />
      <span className="net-label">Stellar testnet</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** The vault's cash: what it can pay without borrowing. */
function CashChip(): ReactNode {
  const { vault } = useSession();
  const position = usePosition(vault);
  if (vault === null) return null;
  if (!position.data) return <Skeleton className="cash-chip-skeleton" width={112} height={36} radius={9} />;
  return (
    <span className="cash-chip" title="Cash in the vault, spendable without borrowing">
      <Logo name="usdc" size={16} decorative />
      <b>{money(position.data.cash)}</b>
      <span>USDC</span>
      <span className="sr-only">in cash</span>
    </span>
  );
}

function ReceiveButton(): ReactNode {
  const { show } = useShellDialogs();
  return (
    <button type="button" className="btn btn-quiet btn-sm receive-btn" onClick={() => show("receive")} aria-haspopup="dialog" aria-label="Receive USDC">
      <QrCode className="i" aria-hidden="true" />
      <span className="receive-btn-label">Receive</span>
    </button>
  );
}

function OwnerMenu({ viewer, compact }: { viewer: Extract<Viewer, { kind: "owner" }>; compact: boolean }): ReactNode {
  const { disconnect } = useSession();
  const { show } = useShellDialogs();
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const hide = (): void => menu.current?.hidePopover();
  return (
    <>
      <button type="button" className="account" popoverTarget={id} aria-label={`${viewer.passkey ? "Your account" : "Your wallet"}, ${short(viewer.account)}`}>
        <WalletMark wallet={viewer.wallet} size={22} />
        <span>{short(viewer.account)}</span>
        {!compact && <ChevronDown className="i" aria-hidden="true" />}
      </button>
      <div id={id} ref={menu} popover="auto" className="account-menu" role="dialog" aria-label={viewer.passkey ? "Your account" : "Your wallet"}>
        <div className="account-menu-who">
          <WalletMark wallet={viewer.wallet} size={36} />
          <div>
            <b>{viewer.passkey ? "Your account" : "Your wallet"}</b>
            <span>{viewer.passkey ? "Signed in with your passkey on this device." : `Signed in with ${viewer.wallet.name} on this device.`}</span>
          </div>
        </div>
        <div className="account-menu-address">
          <code>{viewer.account}</code>
          <CopyButton value={viewer.account} label="Copy wallet address" />
        </div>
        <dl className="account-menu-facts">
          <div>
            <dt>Vault</dt>
            <dd>{viewer.vault && viewer.deployed ? short(viewer.vault, 6, 6) : "Not created yet"}</dd>
          </div>
          <div>
            <dt>Network</dt>
            <dd>Stellar testnet</dd>
          </div>
        </dl>
        <div className="account-menu-actions">
          {viewer.vault && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => {
                hide();
                show("receive");
              }}
            >
              <QrCode className="i" aria-hidden="true" />
              Receive USDC
            </button>
          )}
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => {
              hide();
              void disconnect();
            }}
          >
            <LogOut className="i" aria-hidden="true" />
            Disconnect
          </button>
        </div>
        <Link className="account-menu-link" to="/app/settings" onClick={hide}>
          <Settings className="i" aria-hidden="true" />
          Settings
        </Link>
        <p className="hint">Disconnecting only forgets the wallet here. Your vault and anything already sent stay as they are.</p>
      </div>
    </>
  );
}

/** Who's looking: the owner's wallet menu, or a way in for anyone else. */
export function Account({ compact }: { compact: boolean }): ReactNode {
  const { viewer, lookup } = useSession();
  const { show } = useShellDialogs();
  if (viewer.kind === "owner") return <OwnerMenu viewer={viewer} compact={compact} />;
  if (lookup.pending) return <Skeleton width={compact ? 96 : 150} height={36} radius={9} />;
  return (
    <>
      {viewer.kind === "demo" && !compact && (
        <span className="demo-pill" title="Demo vault, watch-only">
          <Pill tone="split" icon={Eye}>
            <span className="demo-pill-long">Demo vault, watch-only</span>
            <span className="demo-pill-short">Demo</span>
          </Pill>
        </span>
      )}
      <button type="button" className="btn btn-signal btn-sm" onClick={() => show("connect")} aria-haspopup="dialog">
        <WalletIcon className="i" aria-hidden="true" />
        {compact ? "Connect" : "Connect wallet"}
      </button>
    </>
  );
}

/** The workspace's top bar from 768: where you are, search, the network, cash, help, theme, Receive and the account. */
export function TopBar(): ReactNode {
  const { vault } = useSession();
  return (
    <header className="top">
      <Crumb />
      <div className="top-right">
        <SearchButton />
        <NetworkChip />
        <CashChip />
        <Link to="/docs" className="icon-btn help-btn" aria-label="Help" title="Help">
          <CircleHelp className="i" aria-hidden="true" />
        </Link>
        <ThemeToggle />
        {vault && <ReceiveButton />}
        <Account compact={false} />
      </div>
    </header>
  );
}
