import { createContext, useContext, type ReactNode } from "react";

export const UTC = "UTC";

/**
 * The zone a screen shows times in. Public pages, the landing included, show UTC, so a receipt reads
 * the same wherever it's opened. The app shows the visitor's own zone and names it once per screen.
 */
const TimeZone = createContext<string>(UTC);

export function TimeZoneProvider({ zone, children }: { zone: string; children: ReactNode }): ReactNode {
  return <TimeZone.Provider value={zone}>{children}</TimeZone.Provider>;
}

export function useTimeZone(): string {
  return useContext(TimeZone);
}

/** The visitor's zone as the browser reports it. */
export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** How a screen names its zone, once: "UTC", or the visitor's zone such as "Europe/London". */
export function zoneName(zone: string): string {
  return zone.replace(/_/g, " ");
}
