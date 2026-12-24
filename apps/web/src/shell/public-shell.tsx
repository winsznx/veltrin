import { Menu, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router";
import { Mark, Wordmark } from "../ui/brand.tsx";
import { WalletPicker } from "../ui/wallet-picker.tsx";
import { ThemeToggle } from "./app-shell.tsx";

export const REPO_URL = "https://github.com/winsznx/veltrin";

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
      </nav>
      <div className="pnav-right">
        <ThemeToggle />
        <button type="button" className="btn btn-quiet btn-sm pnav-connect" onClick={() => setPicker(true)}>
          Connect wallet
        </button>
        <Link className="btn btn-signal btn-sm" to="/demo">
          Open the demo
        </Link>
        <button type="button" className="icon-btn pnav-menu" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label={menu ? "Close menu" : "Menu"}>
          {menu ? <X className="i" aria-hidden="true" /> : <Menu className="i" aria-hidden="true" />}
        </button>
      </div>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </header>
  );
}

/** The dark band that closes every public page: one call to action, then the footer. */
export function FooterBand({ children }: { children?: ReactNode }): ReactNode {
  return (
    <footer className="band">
      {children}
      <div className="foot">
        <div>
          <span className="brand foot-brand">
            <Mark size={26} color="#E0558C" />
            Veltrin
          </span>
          <p className="note">Testnet only. Credit against XLM in a Blend pool on Stellar, paid out on Base through Circle CCTP.</p>
        </div>
        <div>
          <h2>Product</h2>
          <Link to="/demo">Demo vault</Link>
          <Link to="/start">Get started</Link>
          <Link to="/app/pay/new">Pay</Link>
          <Link to="/app/receive">Get paid</Link>
        </div>
        <div>
          <h2>Proof</h2>
          <Link to="/docs#evidence">Evidence</Link>
          <Link to="/docs#contracts">Contracts</Link>
          <Link to="/status">Status</Link>
          <Link to="/limits">Limits</Link>
        </div>
        <div>
          <h2>Project</h2>
          <Link to="/about">About</Link>
          <Link to="/security">Security</Link>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            Source code
          </a>
        </div>
      </div>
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
