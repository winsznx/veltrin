import type { ReactNode } from "react";
import { Link, Outlet } from "react-router";
import { localZone, TimeZoneProvider } from "../lib/time-zone.tsx";
import { Wordmark } from "../ui/brand.tsx";
import { AppGate, PageSkeleton } from "./app-gate.tsx";
import { NetworkChip, ThemeToggle } from "./top-bar.tsx";

function FocusFrame({ children }: { children: ReactNode }): ReactNode {
  return (
    <TimeZoneProvider zone={localZone()}>
      <div className="shell shell-focused">
        <a className="skip" href="#main">
          Skip to content
        </a>
        <div className="workspace">
          <header className="top">
            <Link to="/" className="focus-brand" aria-label="Veltrin home">
              <Wordmark size={26} />
            </Link>
            <div className="top-right">
              <NetworkChip />
              <ThemeToggle />
              <Link to="/" className="btn btn-quiet btn-sm">
                Back to the site
              </Link>
            </div>
          </header>
          <main id="main" className="page focus-page" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
    </TimeZoneProvider>
  );
}

/**
 * A frame for getting started and creating a vault: the workspace panel with no rail, no search and no bottom bar,
 * only the mark, the network and a way back to the site. Vault creation sits behind the app's gate; the rest are open.
 */
export function FocusShell({ gated = false }: { gated?: boolean }): ReactNode {
  return (
    <FocusFrame>
      {gated ? (
        <AppGate>
          <Outlet />
        </AppGate>
      ) : (
        <Outlet />
      )}
    </FocusFrame>
  );
}

/** The focused frame while its page's code loads. */
export function FocusBooting(): ReactNode {
  return (
    <FocusFrame>
      <PageSkeleton label="Opening Veltrin" />
    </FocusFrame>
  );
}
