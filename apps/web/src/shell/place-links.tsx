import { ArrowDownLeft, CircleHelp, Gauge, House, Receipt, Send, Settings, Split, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { currentPlace, type Place, type PlaceKey } from "./places.ts";

export const PLACE_ICONS: Record<PlaceKey, LucideIcon> = {
  home: House,
  pay: Send,
  "get-paid": ArrowDownLeft,
  credit: Gauge,
  activity: Receipt,
  rules: Split,
  settings: Settings,
  help: CircleHelp,
};

/** Links to places, the current one marked with `aria-current`, which is also what styles it. */
export function PlaceLinks({ places, onPick }: { places: readonly Place[]; onPick?: () => void }): ReactNode {
  const current = currentPlace(useLocation().pathname).place?.key;
  return places.map(({ key, label, to }) => {
    const Icon = PLACE_ICONS[key];
    return (
      <Link key={key} to={to} onClick={onPick} aria-current={current === key ? "page" : undefined}>
        <Icon className="i" aria-hidden="true" />
        <span>{label}</span>
      </Link>
    );
  });
}
