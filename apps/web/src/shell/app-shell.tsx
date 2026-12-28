import { Ellipsis } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, Outlet } from "react-router";
import { localZone, TimeZoneProvider } from "../lib/time-zone.tsx";
import { Wordmark } from "../ui/brand.tsx";
import { Sheet } from "../ui/sheet.tsx";
import { AppGate } from "./app-gate.tsx";
import { CreditCard } from "./credit-card.tsx";
import { PlaceLinks } from "./place-links.tsx";
import { PRIMARY_PLACES, SECONDARY_PLACES } from "./places.ts";
import { Rail } from "./rail.tsx";
import { SearchButton, ShellDialogsProvider } from "./shell-dialogs.tsx";
import { Account, ThemeToggle, TopBar } from "./top-bar.tsx";

export function AppShell(): ReactNode {
  const [more, setMore] = useState(false);
  return (
    <TimeZoneProvider zone={localZone()}>
      <ShellDialogsProvider>
        <div className="shell">
          <a className="skip" href="#main">
            Skip to content
          </a>
          <Rail foot={<CreditCard />} />
          <div className="workspace">
            <TopBar />
            <header className="m-top">
              <Link to="/" aria-label="Veltrin home">
                <Wordmark size={24} />
              </Link>
              <div className="top-right">
                <SearchButton compact />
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
            <PlaceLinks places={PRIMARY_PLACES} />
            <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog">
              <Ellipsis className="i" aria-hidden="true" />
              <span>More</span>
            </button>
          </nav>
          <Sheet open={more} onClose={() => setMore(false)} title="More">
            <nav className="more-nav" aria-label="More">
              <PlaceLinks places={SECONDARY_PLACES} onPick={() => setMore(false)} />
            </nav>
          </Sheet>
        </div>
      </ShellDialogsProvider>
    </TimeZoneProvider>
  );
}
