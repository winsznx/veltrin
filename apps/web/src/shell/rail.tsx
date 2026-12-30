import type { ReactNode } from "react";
import { Link } from "react-router";
import { networkOf, type Network } from "../lib/network-line.ts";
import { useStatus } from "../lib/queries.ts";
import { Wordmark } from "../ui/brand.tsx";
import { PlaceLinks } from "./place-links.tsx";
import { PRIMARY_PLACES, SECONDARY_PLACES } from "./places.ts";

export function useNetwork(): Network {
  const { data, isError } = useStatus();
  return networkOf(data, isError);
}

export function NetworkLine(): ReactNode {
  const { tone, label } = useNetwork();
  return (
    <p className="network-line">
      <span className={`network-dot is-${tone}`} aria-hidden="true" />
      <span>Stellar testnet</span>
      <span className="network-state">{label}</span>
    </p>
  );
}

/** The app's places down the left: the primary ones first, the rest lower down, then the foot. */
export function Rail({ foot }: { foot?: ReactNode }): ReactNode {
  return (
    <aside className="rail">
      <Link to="/" className="rail-brand" aria-label="Veltrin home">
        <Wordmark size={26} />
      </Link>
      <nav className="rail-nav" aria-label="Places">
        <PlaceLinks places={PRIMARY_PLACES} />
      </nav>
      <div className="rail-foot">
        <nav className="rail-nav rail-nav-quiet" aria-label="More places">
          <PlaceLinks places={SECONDARY_PLACES} />
        </nav>
        {foot}
        <NetworkLine />
      </div>
    </aside>
  );
}
