import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router";
import { isTransfer } from "../lib/api.ts";
import { clock, short } from "../lib/format.ts";
import { useActivity, useChains, useStatus } from "../lib/queries.ts";
import { REPO_URL } from "../lib/repo.ts";
import { DEMO_VAULT } from "../lib/session.tsx";
import { verdict } from "../lib/system-status.ts";
import { WAYS_IN } from "../lib/ways-in.ts";
import { Mark, Wordmark } from "../ui/brand.tsx";
import { WalletPicker } from "../ui/wallet-picker.tsx";
import { ThemeToggle } from "./top-bar.tsx";


const LINKS = [
  { to: "/#how", label: "How it works" },
  { to: "/docs", label: "Docs" },
  { to: "/security", label: "Security" },
  { to: "/status", label: "Status" },
];

/** The marketing nav. On the landing it floats over the hero; elsewhere it sits on the page. */
export function PublicNav({ floating = false }: { floating?: boolean }): ReactNode {
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setMenu(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menu]);
  return (
    <header className={`pnav ${floating ? "pnav-float" : ""}`}>
      <Link to="/" aria-label="Veltrin home">
        <Wordmark size={28} />
      </Link>
      <nav className={`pnav-links ${menu ? "is-open" : ""}`} aria-label="Site">
        {LINKS.map(({ to, label }) => (
          <NavLink key={to} to={to} onClick={() => setMenu(false)}>
            {label}
          </NavLink>
        ))}
        <div className="pnav-menu-ways">
          <Link to={WAYS_IN.start.to} onClick={() => setMenu(false)}>
            {WAYS_IN.start.label}
          </Link>
          <Link to={WAYS_IN.signIn.to} onClick={() => setMenu(false)}>
            {WAYS_IN.signIn.label}
          </Link>
          <button
            type="button"
            onClick={() => {
              setMenu(false);
              setPicker(true);
            }}
          >
            {WAYS_IN.wallet.label}
          </button>
          <Link to={WAYS_IN.demo.to} onClick={() => setMenu(false)}>
            {WAYS_IN.demo.label}
          </Link>
        </div>
        <ThemeToggle className="pnav-menu-theme" labelled />
      </nav>
      <div className="pnav-right">
        <ThemeToggle className="icon-btn pnav-theme" />
        <button type="button" className="btn btn-quiet btn-sm pnav-connect" onClick={() => setPicker(true)}>
          {WAYS_IN.wallet.label}
        </button>
        <Link className="btn btn-signal btn-sm" to={WAYS_IN.start.to}>
          {WAYS_IN.start.label}
        </Link>
        <button ref={menuButton} type="button" className="icon-btn pnav-menu" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label={menu ? "Close menu" : "Menu"}>
          {menu ? <X className="i" aria-hidden="true" /> : <Menu className="i" aria-hidden="true" />}
        </button>
      </div>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </header>
  );
}

function LiveStrip(): ReactNode {
  const status = useStatus();
  const activity = useActivity(DEMO_VAULT);
  const chains = useChains();
  const last = activity.data?.filter(isTransfer).find(({ state }) => state === "RECONCILED");
  const live = chains.data?.filter(({ income, payout }) => income || payout).length;
  const summary = status.data && verdict(status.data);
  const checked = status.dataUpdatedAt ? new Date(status.dataUpdatedAt).toISOString().slice(11, 19) : null;
  return (
    <dl className="foot-live" aria-label="Live status, read from the API">
      <div>
        <dt>Status</dt>
        <dd>
          <span className={`dot ${summary?.ok ? "" : "dot-warn"}`} aria-hidden="true" />
          {summary?.short ?? (status.isError ? "The API didn't answer" : "Checking")}
        </dd>
      </div>
      <div>
        <dt>Last settlement</dt>
        <dd>
          {last ? (
            <a href={last.transactions.burn.url} target="_blank" rel="noreferrer">
              {clock(last.createdAt, "UTC")} UTC, <code>{short(last.transactions.burn.hash, 4, 4)}</code>
            </a>
          ) : (
            "None yet"
          )}
        </dd>
      </div>
      <div>
        <dt>Chains live</dt>
        <dd>{live === undefined ? "Checking" : `Stellar and ${live} EVM testnets`}</dd>
      </div>
      <div>
        <dt>Checked</dt>
        <dd>{checked ? `${checked} UTC` : "Checking"}</dd>
      </div>
    </dl>
  );
}

/** Closes every public page: the name, live status, and where everything is. */
export function FooterBand({ children }: { children?: ReactNode }): ReactNode {
  return (
    <footer className="band">
      {children}
      <div className="foot-name">
        <span className="foot-word">
          <Mark size={64} color="var(--mark-on-band)" />
          Veltrin
        </span>
        <p className="foot-card">vel: and/or · trinus: threefold. Pay with cash or credit. Every payment back splits three ways.</p>
      </div>
      <LiveStrip />
      <div className="foot">
        <div>
          <h2>Product</h2>
          <Link to="/demo">Demo vault</Link>
          <Link to="/start">Get started</Link>
          <Link to="/app/pay/new">Pay</Link>
          <Link to="/app/pay/scheduled">Scheduled payments</Link>
          <Link to="/app/receive">Get paid</Link>
        </div>
        <div>
          <h2>Proof</h2>
          <Link to="/docs/evidence">Evidence</Link>
          <Link to="/docs/contracts">Contracts</Link>
          <Link to="/sources">Official sources</Link>
          <Link to="/status">Status</Link>
        </div>
        <div>
          <h2>Project</h2>
          <Link to="/about">About</Link>
          <Link to="/security">Security</Link>
          <Link to="/limits">Limits</Link>
          {REPO_URL && (
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              Source code
            </a>
          )}
        </div>
      </div>
      <p className="foot-note">Testnet only. No real money moves.</p>
      <span className="foot-mark" aria-hidden="true">
        <Mark size={520} color="var(--mark-on-band)" />
      </span>
    </footer>
  );
}

export function PublicShell(): ReactNode {
  return (
    <div className="public">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <PublicNav />
      <main id="main" className="public-main" tabIndex={-1}>
        <Outlet />
      </main>
      <FooterBand />
    </div>
  );
}
