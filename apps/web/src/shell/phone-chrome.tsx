import { ChevronRight, Ellipsis, QrCode, Search } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useSession } from "../lib/session.tsx";
import { Wordmark } from "../ui/brand.tsx";
import { Sheet } from "../ui/sheet.tsx";
import { ThemeChoice } from "../ui/theme-choice.tsx";
import { PLACE_ICONS, PlaceLinks } from "./place-links.tsx";
import { currentPlace, PRIMARY_PLACES, SECONDARY_PLACES } from "./places.ts";
import { NetworkLine } from "./rail.tsx";
import { SearchButton, useShellDialogs } from "./shell-dialogs.tsx";
import { Account } from "./top-bar.tsx";
import { useToolbarGap } from "./use-toolbar-gap.ts";

/** The phone's top bar: the mark, search, Receive and who's looking. */
export function PhoneTopBar(): ReactNode {
  const { vault } = useSession();
  const { show } = useShellDialogs();
  return (
    <header className="m-top">
      <Link to="/" aria-label="Veltrin home">
        <Wordmark size={24} />
      </Link>
      <div className="top-right">
        <SearchButton compact />
        {vault && (
          <button type="button" className="icon-btn" onClick={() => show("receive")} aria-haspopup="dialog" aria-label="Receive USDC">
            <QrCode className="i" aria-hidden="true" />
          </button>
        )}
        <Account compact />
      </div>
    </header>
  );
}

function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }): ReactNode {
  const { vault } = useSession();
  const { show } = useShellDialogs();
  const { pathname } = useLocation();
  const here = currentPlace(pathname).place;
  return (
    <Sheet open={open} onClose={onClose} title="More">
      <div className="more">
        <nav className="more-nav" aria-label="More places">
          <button
            type="button"
            onClick={() => {
              onClose();
              show("palette");
            }}
            aria-haspopup="dialog"
          >
            <Search className="i" aria-hidden="true" />
            <span>Search</span>
            <ChevronRight className="i more-chevron" aria-hidden="true" />
          </button>
          {SECONDARY_PLACES.map((place) => {
            const Icon = PLACE_ICONS[place.key];
            return (
              <Link key={place.key} to={place.to} onClick={onClose} aria-current={here?.key === place.key ? "page" : undefined}>
                <Icon className="i" aria-hidden="true" />
                <span>{place.label}</span>
                <ChevronRight className="i more-chevron" aria-hidden="true" />
              </Link>
            );
          })}
        </nav>
        <section className="more-theme" aria-label="Theme">
          <h3>Theme</h3>
          <ThemeChoice />
          <p className="hint">System follows your device's light or dark setting.</p>
        </section>
        {vault && (
          <button
            type="button"
            className="btn btn-quiet btn-block"
            onClick={() => {
              onClose();
              show("receive");
            }}
          >
            <QrCode className="i" aria-hidden="true" />
            Receive USDC
          </button>
        )}
        <NetworkLine />
      </div>
    </Sheet>
  );
}

/** The phone's bottom bar: the four primary places, and More for the rest. */
export function PhoneTabs(): ReactNode {
  const [more, setMore] = useState(false);
  const { pathname, search } = useLocation();
  const [readingOut] = useState(() => new URLSearchParams(search).has("viewport"));
  const probe = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLParagraphElement>(null);
  useToolbarGap(probe, readout);
  const secondary = SECONDARY_PLACES.some(({ key }) => currentPlace(pathname).place?.key === key);
  return (
    <>
      <div ref={probe} className="viewport-probe" aria-hidden="true" />
      {readingOut && <p ref={readout} className="viewport-readout" aria-hidden="true" />}
      <nav className="tabs" aria-label="Places">
        <PlaceLinks places={PRIMARY_PLACES} />
        <button type="button" className={secondary ? "is-here" : undefined} onClick={() => setMore(true)} aria-haspopup="dialog">
          <Ellipsis className="i" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
      <MoreSheet open={more} onClose={() => setMore(false)} />
    </>
  );
}
