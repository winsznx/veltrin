import { ArrowDownLeft, ArrowUpRight, Wallet as WalletIcon } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { ActivityItem, Chain } from "../../lib/api.ts";
import { clock, fromUnits, money } from "../../lib/format.ts";
import { useActivity, useChains } from "../../lib/queries.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { ChainTag, Logo, Wordmark } from "../../ui/brand.tsx";
import { AnimatedList } from "../../ui/bits/animated-list.tsx";
import { Grainient } from "../../ui/bits/grainient.tsx";
import { Skeleton } from "../../ui/states.tsx";
import { TransferPill } from "../../ui/status.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";

const FEED_LENGTH = 5;

function amountOf(item: ActivityItem): string {
  if (item.direction === "in" && item.allocation) return fromUnits(item.allocation.received, 7);
  return item.delivered ?? item.sent ?? "0";
}

function FeedRow({ item }: { item: ActivityItem }): ReactNode {
  const out = item.direction === "out";
  const chain = item.chain ?? { key: "base-sepolia", name: "Base Sepolia" };
  return (
    <div className="feed-row">
      <span className={`feed-dir ${out ? "out" : "in"}`}>{out ? <ArrowUpRight className="i" /> : <ArrowDownLeft className="i" />}</span>
      <span className="feed-what">
        <b>
          {out ? "Paid" : "Got paid"} {money(amountOf(item))} USDC
        </b>
        <small>
          {out ? "to" : "from"} <ChainTag chain={chain.key} label={chain.name.replace(/ Sepolia$/, "")} />
          {item.direction === "in" && item.allocation && Number(item.allocation.repaid) > 0 && <span className="feed-repaid">{money(fromUnits(item.allocation.repaid, 7))} repaid</span>}
        </small>
      </span>
      <span className="feed-state">
        <TransferPill state={item.state} direction={item.direction} />
        <small>{clock(item.createdAt, "UTC")}</small>
      </span>
    </div>
  );
}

/** The demo vault's real activity, newest first. A payment that lands while the page is open slides in at the top. */
function Device(): ReactNode {
  const activity = useActivity(DEMO_VAULT);
  const items = activity.data?.slice(0, FEED_LENGTH);
  return (
    <div className="device" aria-label="The demo vault's latest payments, live from testnet" role="region">
      <div className="device-top">
        <Wordmark size={20} />
        <span className="device-live">
          <span className="dot" aria-hidden="true" />
          Live on testnet
        </span>
      </div>
      <p className="device-title">Activity</p>
      {items ? (
        <AnimatedList className="feed" label="Latest payments" items={items} getKey={(item) => item.id} renderItem={(item) => <FeedRow item={item} />} />
      ) : activity.isError ? (
        <p className="device-quiet">The demo vault's activity didn't load. Open the demo to try again.</p>
      ) : (
        <div className="feed">
          {Array.from({ length: FEED_LENGTH }, (_, index) => (
            <Skeleton key={index} width="100%" height={52} radius={12} />
          ))}
        </div>
      )}
    </div>
  );
}

interface Route {
  chain: Chain;
  side: "in" | "out";
}

/** One chip per proven direction: income chains on the left, payout chains on the right. */
function routesOf(chains: Chain[]): Route[] {
  return [...chains.filter(({ income }) => income).map((chain): Route => ({ chain, side: "in" })), ...chains.filter(({ payout }) => payout).map((chain): Route => ({ chain, side: "out" }))];
}

function RouteChip({ route, index }: { route: Route; index: number }): ReactNode {
  const name = route.chain.name.replace(/ Sepolia$/, "");
  const logo = route.chain.key === "base-sepolia" ? "base" : route.chain.key === "ethereum-sepolia" ? "ethereum" : null;
  return (
    <li className={`route-chip ${route.side}`} style={{ "--n": index } as CSSProperties}>
      <span className="route-icon">{logo ? <Logo name={logo} size={18} decorative /> : <span className="route-letter">{name[0]}</span>}</span>
      <span>
        <b>{route.side === "in" ? `From ${name}` : `To ${name}`}</b>
        <small>{route.side === "in" ? "into an invoice" : "from your vault"}</small>
      </span>
    </li>
  );
}

export function Hero(): ReactNode {
  const chains = useChains();
  const [picker, setPicker] = useState(false);
  const routes = chains.data ? routesOf(chains.data) : [];
  const income = routes.filter(({ side }) => side === "in");
  const payout = routes.filter(({ side }) => side === "out");
  return (
    <section className="screen hero" aria-labelledby="hero-claim">
      <div className="hero-backdrop" aria-hidden="true">
        <Grainient tone="hero" />
      </div>
      <div className="hero-grid">
        <div className="hero-copy">
          <p className="screen-label">
            <Logo name="stellar" size={15} decorative />
            Live on Stellar testnet
          </p>
          <h1 id="hero-claim">Your next payment pays this one back.</h1>
          <p className="screen-line">
            Pay anyone in USDC on Base, Arbitrum or Ethereum from cash, a sale, or credit against what you hold. When you get paid, your rule repays the credit first.
          </p>
          <div className="hero-cta">
            <Link className="btn btn-signal btn-lg" to="/demo">
              Open the demo
            </Link>
            <button type="button" className="btn btn-quiet btn-lg" onClick={() => setPicker(true)}>
              <WalletIcon className="i" aria-hidden="true" />
              Connect wallet
            </button>
          </div>
        </div>
        <div className="hero-stage">
          <ul className="routes routes-in" aria-label="Chains income comes from">
            {income.map((route, index) => (
              <RouteChip key={`in-${route.chain.key}`} route={route} index={index} />
            ))}
          </ul>
          <Device />
          <ul className="routes routes-out" aria-label="Chains payouts go to">
            {payout.map((route, index) => (
              <RouteChip key={`out-${route.chain.key}`} route={route} index={index} />
            ))}
          </ul>
        </div>
      </div>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </section>
  );
}
