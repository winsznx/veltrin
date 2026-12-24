import { ArrowDownLeft, CirclePlus, Ellipsis, Eye, Gauge, LayoutDashboard, Moon, Receipt, Send, Settings, Split, Sun, Wallet as WalletIcon } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { ActivityItem, Position } from "../../lib/api.ts";
import { between, clock, fromUnits, money, seconds, short } from "../../lib/format.ts";
import { useActivity, usePosition } from "../../lib/queries.ts";
import { DEMO_VAULT } from "../../lib/session.tsx";
import { useTheme } from "../../lib/theme.ts";
import { Avatar } from "../../ui/avatar.tsx";
import { Logo, Wordmark } from "../../ui/brand.tsx";
import { ErrorState, Skeleton } from "../../ui/states.tsx";
import { Pill, TransferPill } from "../../ui/status.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";
import { OverviewBoard, OverviewSkeleton } from "../app/overview.tsx";
import { useWidth } from "./fit.ts";

const NAV = [
  { icon: LayoutDashboard, label: "Overview" },
  { icon: Send, label: "Pay" },
  { icon: ArrowDownLeft, label: "Get paid" },
  { icon: CirclePlus, label: "Add funds" },
  { icon: Gauge, label: "Credit" },
  { icon: Split, label: "Your rule" },
  { icon: Receipt, label: "Activity" },
  { icon: Settings, label: "Settings" },
];

interface Live {
  position: Position | undefined;
  activity: ActivityItem[] | undefined;
  error: unknown;
}

function Board({ live }: { live: Live }): ReactNode {
  if (live.error) return <ErrorState title="The demo vault didn't load" error={live.error} />;
  if (!live.position || !live.activity) return <OverviewSkeleton />;
  return <OverviewBoard position={live.position} activity={live.activity} />;
}

/**
 * The real app shell and Overview, rendered at a real screen size and scaled into a device.
 * It is a picture of the product, so it takes no focus and is hidden from assistive tech.
 */
function FramedApp({ width, height, scale, live }: { width: number; height: number; scale: number; live: Live }): ReactNode {
  const theme = useTheme();
  const checked = live.position ? clock(new Date(live.position.prices.checkedAt * 1000).toISOString(), "UTC") : null;
  return (
    <div className="frame-clip" style={{ width: width * scale, height: height * scale }}>
      <div className="app-root frame-app" style={{ width, height, transform: `scale(${scale})` }} inert aria-hidden="true">
        <div className="app">
          <aside className="side">
            <span className="side-brand">
              <Wordmark size={26} />
            </span>
            <nav className="nav">
              {NAV.map(({ icon: Icon, label }, index) => (
                <a key={label} className={index === 0 ? "active" : undefined}>
                  <Icon className="i" />
                  <span>{label}</span>
                </a>
              ))}
            </nav>
            <div className="side-foot">
              <div className="vault-card">
                <div className="row">
                  <Logo name="stellar" size={22} decorative />
                  <div>
                    <b>Vault {short(DEMO_VAULT)}</b>
                    <small>Blend pool, Stellar testnet</small>
                  </div>
                </div>
                {checked && <Pill tone="done">Prices checked {checked} UTC</Pill>}
              </div>
            </div>
          </aside>
          <div className="app-main">
            <header className="top">
              <div className="crumb">
                <b>Overview</b>
              </div>
              <div className="top-right">
                <span className="net">
                  <Logo name="stellar" size={15} decorative />
                  Stellar testnet
                </span>
                <span className="icon-btn">{theme === "dark" ? <Sun className="i" /> : <Moon className="i" />}</span>
                <Pill tone="split" icon={Eye}>
                  Demo vault, watch-only
                </Pill>
                <span className="btn btn-signal btn-sm">
                  <WalletIcon className="i" />
                  Connect wallet
                </span>
              </div>
            </header>
            <header className="m-top">
              <Wordmark size={24} />
              <div className="top-right">
                <span className="icon-btn">{theme === "dark" ? <Sun className="i" /> : <Moon className="i" />}</span>
                <span className="btn btn-signal btn-sm">
                  <WalletIcon className="i" />
                  Connect
                </span>
              </div>
            </header>
            <main className="page">
              <Board live={live} />
            </main>
          </div>
          <nav className="tabs">
            {NAV.filter(({ label }) => ["Overview", "Pay", "Get paid", "Activity"].includes(label)).map(({ icon: Icon, label }, index) => (
              <a key={label} className={index === 0 ? "active" : undefined}>
                <Icon className="i" />
                <span>{label}</span>
              </a>
            ))}
            <a>
              <Ellipsis className="i" />
              <span>More</span>
            </a>
          </nav>
        </div>
      </div>
    </div>
  );
}

interface Geometry {
  w: number;
  h: number;
  horizon: number;
  lap: { x: number; w: number; pad: number; chin: number };
  deck: { over: number; h: number };
  phone: { x: number; w: number; pad: number; r: number; status: number; bottom: number };
  base: { x: number; y: number; size: number };
  out: string;
  back: string[];
  outChip: { x: number; y: number };
  inChip: { x: number; y: number };
  compact: boolean;
}

/** Authored at a fixed size and scaled as one piece. One key light at the top left. */
const WIDE: Geometry = {
  w: 900,
  h: 760,
  horizon: 600,
  lap: { x: 110, w: 740, pad: 12, chin: 20 },
  deck: { over: 30, h: 28 },
  phone: { x: 30, w: 176, pad: 7, r: 30, status: 18, bottom: 716 },
  base: { x: 846, y: 58, size: 54 },
  out: "M118 322 C 118 140, 300 52, 812 58",
  back: ["M846 112 C 902 230, 902 560, 862 640 C 832 700, 770 726, 690 729", "M352 729 C 300 729, 258 724, 214 714"],
  outChip: { x: 372, y: 92 },
  inChip: { x: 521, y: 729 },
  compact: false,
};

const COMPACT: Geometry = {
  w: 390,
  h: 430,
  horizon: 336,
  lap: { x: 80, w: 298, pad: 6, chin: 10 },
  deck: { over: 12, h: 14 },
  phone: { x: 10, w: 114, pad: 5, r: 19, status: 12, bottom: 408 },
  base: { x: 352, y: 34, size: 40 },
  out: "M67 150 C 67 70, 150 32, 328 34",
  back: ["M352 72 C 392 150, 392 320, 352 372 C 340 388, 330 398, 318 404"],
  outChip: { x: 196, y: 82 },
  inChip: { x: 232, y: 410 },
  compact: true,
};

const APP = { lap: { w: 1280, h: 800 }, phone: { w: 390, h: 844 } };

function Laptop({ g, live }: { g: Geometry; live: Live }): ReactNode {
  const screenW = g.lap.w - g.lap.pad * 2;
  const scale = screenW / APP.lap.w;
  const lidH = APP.lap.h * scale + g.lap.pad + g.lap.chin;
  const deckTop = g.horizon + 14;
  const lidTop = deckTop - lidH;
  const deck: CSSProperties = { left: g.lap.x - g.deck.over, top: deckTop, width: g.lap.w + g.deck.over * 2, height: g.deck.h };
  return (
    <>
      <div className="soft" style={{ left: g.lap.x + 50, top: lidTop + 40, width: g.lap.w, height: lidH, borderRadius: 40, background: "var(--cast)", filter: `blur(${g.compact ? 16 : 42}px)` }} />
      <div className="soft" style={{ left: g.lap.x + g.lap.w * 0.2, top: deckTop + g.deck.h * 0.6, width: g.lap.w * 1.05, height: g.deck.h * 2.2, background: "radial-gradient(ellipse at 40% 40%, var(--cast), transparent 70%)", filter: `blur(${g.compact ? 4 : 10}px)` }} />
      <div className="soft" style={{ left: g.lap.x + g.lap.w * 0.15, top: deckTop + g.deck.h, width: g.lap.w * 0.7, height: g.deck.h * 3, background: "radial-gradient(ellipse at 50% 30%, var(--glow), transparent 70%)" }} />
      <div className="reflect" style={{ left: deck.left, top: deckTop + g.deck.h, width: deck.width, height: g.deck.h * 1.4, background: "linear-gradient(90deg, var(--alu-a), var(--alu-b))" }} />
      <div className="lid" style={{ left: g.lap.x, top: lidTop, width: g.lap.w, height: lidH, padding: `${g.lap.pad}px ${g.lap.pad}px ${g.lap.chin}px`, borderRadius: g.compact ? "9px 9px 2px 2px" : undefined }}>
        <FramedApp width={APP.lap.w} height={APP.lap.h} scale={scale} live={live} />
      </div>
      <div className="deck" style={deck} />
    </>
  );
}

function Phone({ g, live, time }: { g: Geometry; live: Live; time: string }): ReactNode {
  const p = g.phone;
  const screenW = p.w - p.pad * 2;
  const scale = screenW / APP.phone.w;
  const screenH = APP.phone.h * scale;
  const phoneH = screenH + p.status + p.pad * 2;
  const top = p.bottom - phoneH;
  const inner = p.r - p.pad;
  const body = (reflection: boolean) => (
    <div className={`phone ${reflection ? "reflect" : ""}`} style={{ left: p.x, top: reflection ? p.bottom : top, width: p.w, height: phoneH, padding: p.pad, borderRadius: p.r }}>
      <span className="isl" style={{ top: p.pad + p.status * 0.18, width: p.w * 0.3, height: p.status * 0.72, borderRadius: p.status }} />
      <div className="status" style={{ height: p.status, padding: `0 ${p.w * 0.1}px 0 ${p.w * 0.12}px`, fontSize: p.status * 0.46, borderRadius: `${inner}px ${inner}px 0 0` }}>
        <span>{time}</span>
        <svg width={p.status * 1.2} height={p.status * 0.42} viewBox="0 0 30 10" fill="currentColor">
          <rect x="0" y="6" width="3" height="4" rx="1" />
          <rect x="4.5" y="4" width="3" height="6" rx="1" />
          <rect x="9" y="2" width="3" height="8" rx="1" />
          <rect x="17" y="1" width="12" height="8" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <rect x="18.8" y="2.8" width="7.5" height="4.4" rx="1.2" />
        </svg>
      </div>
      <div className="phone-screen" style={{ borderRadius: `0 0 ${inner}px ${inner}px` }}>
        {reflection ? <div style={{ width: screenW, height: screenH, background: "var(--canvas)" }} /> : <FramedApp width={APP.phone.w} height={APP.phone.h} scale={scale} live={live} />}
      </div>
    </div>
  );
  return (
    <>
      <div className="soft" style={{ left: p.x + p.w * 0.25, top: p.bottom - (g.compact ? 4 : 8), width: p.w * 1.6, height: g.compact ? 10 : 22, background: "radial-gradient(ellipse at 30% 50%, var(--contact), transparent 70%)", filter: `blur(${g.compact ? 2 : 4}px)` }} />
      {body(true)}
      {body(false)}
    </>
  );
}

function OutChip({ item }: { item: ActivityItem | undefined }): ReactNode {
  if (!item) return <Skeleton width={260} height={66} radius={14} />;
  const took = between(item.timeline, "SOURCE_SUBMITTING", "DELIVERY_CONFIRMED");
  return (
    <>
      <div className="line">
        <Avatar address={item.recipient} size={26} />
        <b>Paid {money(item.delivered ?? item.sent ?? "0")} USDC to Base</b>
      </div>
      <div className="line">
        <TransferPill state={item.state} direction="out" />
        <span className="muted">{took !== null ? `in ${seconds(took)}, ` : ""}no XLM sold</span>
      </div>
    </>
  );
}

function InChip({ item }: { item: ActivityItem | undefined }): ReactNode {
  if (!item) return <Skeleton width={300} height={22} radius={8} />;
  const received = item.allocation ? fromUnits(item.allocation.received, 7) : (item.sent ?? "0");
  return (
    <div className="line">
      <ArrowDownLeft className="i" aria-hidden="true" />
      <b>Got paid {money(received)} USDC from Base</b>
      {item.allocation && <span className="muted">{money(fromUnits(item.allocation.repaid, 7))} repaid by your rule</span>}
    </div>
  );
}

function Scene({ g, live }: { g: Geometry; live: Live }): ReactNode {
  const lastOut = live.activity?.find(({ direction }) => direction === "out");
  const lastIn = live.activity?.find(({ direction }) => direction === "in");
  const time = live.position ? clock(live.position.checkedAt) : "";
  return (
    <div className={`scene ${g.compact ? "scene-compact" : ""}`} style={{ width: g.w, height: g.h }}>
      <div className="desk" style={{ top: g.horizon }} />
      <svg className="scene-route" viewBox={`0 0 ${g.w} ${g.h}`} width={g.w} height={g.h} aria-hidden="true">
        <path className="route-out" d={g.out} />
        {g.back.map((d) => (
          <path key={d} className="route-back" d={d} />
        ))}
      </svg>
      <Laptop g={g} live={live} />
      <Phone g={g} live={live} time={time} />
      <div className="scene-node" style={{ left: g.base.x, top: g.base.y }}>
        <span className="disc" style={{ width: g.base.size, height: g.base.size }}>
          <Logo name="base" size={Math.round(g.base.size * 0.48)} decorative />
        </span>
        <span className="node-label">Base</span>
      </div>
      {!live.error && (
        <>
          <div className="scene-chip" style={{ left: g.outChip.x, top: g.outChip.y }}>
            <OutChip item={lastOut} />
          </div>
          <div className="scene-chip" style={{ left: g.inChip.x, top: g.inChip.y }}>
            <InChip item={lastIn} />
          </div>
        </>
      )}
    </div>
  );
}

/** Screen 1. The real Overview of the funded demo vault, on a laptop and a phone. */
export function Hero(): ReactNode {
  const position = usePosition(DEMO_VAULT);
  const activity = useActivity(DEMO_VAULT);
  const live: Live = { position: position.data, activity: activity.data, error: position.error ?? activity.error };
  const [slot, width] = useWidth<HTMLDivElement>();
  const [picker, setPicker] = useState(false);
  const g = width >= 560 ? WIDE : COMPACT;
  const scale = width > 0 ? Math.min(width / g.w, g.compact ? 1.5 : 1.25) : 0;
  return (
    <section className="screen hero" aria-labelledby="hero-claim">
      <div className="hero-grid">
        <div className="hero-copy">
          <p className="screen-label">
            <Logo name="stellar" size={15} decorative />
            Live on Stellar testnet
          </p>
          <h1 id="hero-claim">Own more. Move freely.</h1>
          <p className="screen-line">Pay anyone on Base from credit against the XLM you keep on Stellar. When you get paid, your rule pays the debt down first.</p>
          <div className="hero-cta">
            <Link className="btn btn-signal btn-lg" to="/demo">
              Open the demo
            </Link>
            <button type="button" className="btn btn-quiet btn-lg" onClick={() => setPicker(true)}>
              <WalletIcon className="i" aria-hidden="true" />
              Connect wallet
            </button>
          </div>
          <div className="built">
            Runs on
            <span>
              <Logo name="stellar" size={18} decorative />
              Stellar
            </span>
            <span>
              <Logo name="circle" size={18} decorative />
              Circle CCTP
            </span>
            <span>
              <Logo name="base" size={16} decorative />
              Base
            </span>
            <span>
              <Logo name="usdc" size={18} decorative />
              USDC
            </span>
          </div>
        </div>
        <div className="hero-slot" ref={slot}>
          <div className="scene-fit" style={{ height: g.h * scale }} role="img" aria-label="Veltrin's Overview of the demo vault on a laptop and a phone, with the route out to Base and back.">
            {scale > 0 && (
              <div className="scene-scale" style={{ transform: `scale(${scale})`, width: g.w, height: g.h }}>
                <Scene g={g} live={live} />
              </div>
            )}
          </div>
        </div>
      </div>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </section>
  );
}
