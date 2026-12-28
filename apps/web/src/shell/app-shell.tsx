import type { ReactNode } from "react";
import { Outlet } from "react-router";
import { localZone, TimeZoneProvider } from "../lib/time-zone.tsx";
import { AppGate } from "./app-gate.tsx";
import { CreditCard } from "./credit-card.tsx";
import { PhoneTabs, PhoneTopBar } from "./phone-chrome.tsx";
import { Rail } from "./rail.tsx";
import { ShellDialogsProvider } from "./shell-dialogs.tsx";
import { TopBar } from "./top-bar.tsx";

export function AppShell(): ReactNode {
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
              <AppGate>
                <Outlet />
              </AppGate>
            </main>
          </div>
          <PhoneTabs />
        </div>
      </ShellDialogsProvider>
    </TimeZoneProvider>
  );
}
