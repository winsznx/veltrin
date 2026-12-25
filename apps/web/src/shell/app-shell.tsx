import {
  ArrowDownLeft,
  CalendarClock,
  ChevronDown,
  CirclePlus,
  Ellipsis,
  Eye,
  Gauge,
  LayoutDashboard,
  LogOut,
  Moon,
  Receipt,
  Send,
  Settings,
  Split,
  Sun,
  Wallet as WalletIcon,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useMatches } from "react-router";
import { short } from "../lib/format.ts";
import { usePosition } from "../lib/queries.ts";
import { useSession } from "../lib/session.tsx";
import { setTheme, useTheme } from "../lib/theme.ts";
import { localZone, TimeZoneProvider } from "../lib/time-zone.tsx";
import { Logo, Wordmark } from "../ui/brand.tsx";
import { CopyButton } from "../ui/copy.tsx";
import { Sheet } from "../ui/sheet.tsx";
import { Pill } from "../ui/status.tsx";
import { WalletPicker } from "../ui/wallet-picker.tsx";
import { AppGate } from "./app-gate.tsx";

export interface RouteHandle {
  title?: string;
  /** Routes that work before the owner has a vault, like creating one. */
  withoutVault?: boolean;
}

interface NavItem {
  to: string;
  icon: LucideIcon;
  label: string;
  end?: boolean;
}

const NAV: NavItem[] = [
  { to: "/app", icon: LayoutDashboard, label: "Overview", end: true },
  { to: "/app/pay/new", icon: Send, label: "Pay" },
  { to: "/app/pay/scheduled", icon: CalendarClock, label: "Scheduled" },
  { to: "/app/receive", icon: ArrowDownLeft, label: "Get paid" },
  { to: "/app/fund", icon: CirclePlus, label: "Add funds" },
  { to: "/app/credit", icon: Gauge, label: "Credit" },
  { to: "/app/rules", icon: Split, label: "Your rule" },
  { to: "/app/activity", icon: Receipt, label: "Activity" },
  { to: "/app/settings", icon: Settings, label: "Settings" },
];
const TABS = NAV.filter(({ label }) => ["Overview", "Pay", "Get paid", "Activity"].includes(label));
const MORE = NAV.filter((item) => !TABS.includes(item));

function NavLinks({ items, onPick }: { items: NavItem[]; onPick?: () => void }): ReactNode {
  const location = useLocation();
  return items.map(({ to, icon: Icon, label, end }) => {
    const section = to === "/app/pay/new" ? "/app/pay" : to === "/app/receive" ? "/app/invoices" : null;
    const inSection = section !== null && location.pathname.startsWith(section) && !location.pathname.startsWith("/app/pay/scheduled");
    return (
      <NavLink key={to} to={to} end={end} onClick={onPick} className={({ isActive }) => (isActive || inSection ? "active" : undefined)} aria-current={inSection ? "page" : undefined}>
        <Icon className="i" aria-hidden="true" />
        <span>{label}</span>
      </NavLink>
    );
  });
}

export function ThemeToggle(): ReactNode {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" className="icon-btn" onClick={() => setTheme(next)} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === "dark" ? <Sun className="i" aria-hidden="true" /> : <Moon className="i" aria-hidden="true" />}
    </button>
  );
}

function VaultCard(): ReactNode {
  const { vault } = useSession();
  const position = usePosition(vault);
  if (!vault) return null;
  return (
    <div className="vault-card">
      <div className="row">
        <Logo name="stellar" size={22} decorative />
        <div>
          <b>Vault {short(vault)}</b>
          <small>Blend pool, Stellar testnet</small>
        </div>
      </div>
      {position.data &&
        (position.data.prices.ok ? (
          <Pill tone="done">Prices checked {new Date(position.data.prices.checkedAt * 1000).toISOString().slice(11, 16)} UTC</Pill>
        ) : (
          <Pill tone="warn">Prices need a look</Pill>
        ))}
    </div>
  );
}

function Account({ compact }: { compact: boolean }): ReactNode {
  const { viewer, disconnect } = useSession();
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  if (viewer.kind === "owner") {
    return (
      <>
        <button type="button" className="account" onClick={() => setMenu(true)} aria-haspopup="dialog">
          <img src={viewer.wallet.icon} alt="" width={22} height={22} />
          <span>{short(viewer.account)}</span>
          {!compact && <ChevronDown className="i" aria-hidden="true" />}
        </button>
        <Sheet open={menu} onClose={() => setMenu(false)} title="Your wallet">
          <div className="account-sheet">
            <div className="account-line">
              <img src={viewer.wallet.icon} alt="" width={36} height={36} />
              <div>
                <b>{viewer.wallet.name}</b>
                <code>{viewer.account}</code>
              </div>
              <CopyButton value={viewer.account} label="Copy address" />
            </div>
            <Link className="btn btn-quiet btn-block" to="/app/settings" onClick={() => setMenu(false)}>
              <Settings className="i" aria-hidden="true" />
              Settings
            </Link>
            <button
              type="button"
              className="btn btn-quiet btn-block"
              onClick={() => {
                setMenu(false);
                void disconnect();
              }}
            >
              <LogOut className="i" aria-hidden="true" />
              Disconnect
            </button>
            <p className="hint">Disconnecting only forgets the wallet here. Your vault and anything already sent stay as they are.</p>
          </div>
        </Sheet>
      </>
    );
  }
  return (
    <>
      {viewer.kind === "demo" && !compact && (
        <Pill tone="split" icon={Eye}>
          Demo vault, watch-only
        </Pill>
      )}
      <button type="button" className="btn btn-signal btn-sm" onClick={() => setPicker(true)}>
        <WalletIcon className="i" aria-hidden="true" />
        {compact ? "Connect" : "Connect wallet"}
      </button>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </>
  );
}

function Crumb(): ReactNode {
  const matches = useMatches();
  const titled = matches.filter((match) => (match.handle as RouteHandle | undefined)?.title);
  return (
    <div className="crumb">
      {titled.map((match, index) => {
        const title = (match.handle as RouteHandle).title!;
        const last = index === titled.length - 1;
        return last ? (
          <b key={match.id}>{title}</b>
        ) : (
          <span key={match.id} className="crumb-part">
            <Link to={match.pathname}>{title}</Link>
            <span aria-hidden="true">/</span>
          </span>
        );
      })}
    </div>
  );
}

export function AppShell(): ReactNode {
  const [more, setMore] = useState(false);
  return (
    <TimeZoneProvider zone={localZone()}>
      <div className="app">
        <a className="skip" href="#main">
          Skip to content
        </a>
        <aside className="side">
          <Link to="/" className="side-brand" aria-label="Veltrin home">
            <Wordmark size={26} />
          </Link>
          <nav className="nav" aria-label="App">
            <NavLinks items={NAV} />
          </nav>
          <div className="side-foot">
            <VaultCard />
          </div>
        </aside>
        <div className="app-main">
          <header className="top">
            <Crumb />
            <div className="top-right">
              <span className="net">
                <Logo name="stellar" size={15} decorative />
                Stellar testnet
              </span>
              <ThemeToggle />
              <Account compact={false} />
            </div>
          </header>
          <header className="m-top">
            <Link to="/" aria-label="Veltrin home">
              <Wordmark size={24} />
            </Link>
            <div className="top-right">
              <ThemeToggle />
              <Account compact />
            </div>
          </header>
          <main id="main" className="page" tabIndex={-1}>
            <AppGate>
              <Outlet />
            </AppGate>
          </main>
        </div>
        <nav className="tabs" aria-label="App">
          <NavLinks items={TABS} />
          <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog">
            <Ellipsis className="i" aria-hidden="true" />
            <span>More</span>
          </button>
        </nav>
        <Sheet open={more} onClose={() => setMore(false)} title="More">
          <nav className="more-nav" aria-label="More">
            <NavLinks items={MORE} onPick={() => setMore(false)} />
          </nav>
        </Sheet>
      </div>
    </TimeZoneProvider>
  );
}
