import type { ReactNode } from "react";
import { Outlet } from "react-router";
import { localZone, TimeZoneProvider } from "../lib/time-zone.tsx";
import { AppGate, PageSkeleton } from "./app-gate.tsx";
import { CreditCard } from "./credit-card.tsx";
import { PhoneTabs, PhoneTopBar } from "./phone-chrome.tsx";
import { Rail } from "./rail.tsx";
import { ShellDialogsProvider } from "./shell-dialogs.tsx";
import { TopBar } from "./top-bar.tsx";

function AppFrame({ children }: { children: ReactNode }): ReactNode {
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
            <PhoneTopBar />
            <main id="main" className="page" tabIndex={-1}>
              {children}
            </main>
          </div>
          <PhoneTabs />
        </div>
      </ShellDialogsProvider>
    </TimeZoneProvider>
  );
}

/** The app: a rail of places, a top bar and the page in a workspace panel, or a phone's top and bottom bars. */
export function AppShell(): ReactNode {
  return (
    <AppFrame>
      <AppGate>
        <Outlet />
      </AppGate>
    </AppFrame>
  );
}

/** The same frame while the first page's code loads, so only the page area waits. */
export function AppBooting(): ReactNode {
  return (
    <AppFrame>
      <PageSkeleton label="Opening Veltrin" />
    </AppFrame>
  );
}
