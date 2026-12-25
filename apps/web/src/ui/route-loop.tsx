import { ArrowDownLeft, Send } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { isTransfer, type ActivityItem, type Rule, type TransferActivity } from "../lib/api.ts";
import { between, fromUnits, money, seconds } from "../lib/format.ts";
import { chainLogo, Logo } from "./brand.tsx";
import { TransferPill } from "./status.tsx";

const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = matchMedia("(prefers-reduced-motion: reduce)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    reducedMotion,
    () => true,
  );
}

interface Geometry {
  w: number;
  h: number;
  l: number;
  r: number;
  y: number;
  top: number;
  bot: number;
  half: number;
}

const WIDE: Geometry = { w: 600, h: 340, l: 84, r: 516, y: 170, top: 58, bot: 282, half: 24 };
const COMPACT: Geometry = { w: 350, h: 230, l: 46, r: 304, y: 115, top: 40, bot: 190, half: 19 };

function paths(g: Geometry) {
  return {
    out: `M${g.l} ${g.y - g.half} C ${g.l + 30} ${g.top - 30}, ${g.r - 30} ${g.top - 30}, ${g.r} ${g.y - g.half}`,
    back: `M${g.r} ${g.y + g.half} C ${g.r - 30} ${g.bot + 30}, ${g.l + 30} ${g.bot + 30}, ${g.l} ${g.y + g.half}`,
  };
}

/** The two routes as one picture: solid out to another chain, dashed back as income. A dot rides a route only while money is on it. */
function Route({ g, outMoving, inMoving, id }: { g: Geometry; outMoving: boolean; inMoving: boolean; id: string }): ReactNode {
  const still = useReducedMotion();
  const { out, back } = paths(g);
  return (
    <svg className="loop-route" viewBox={`0 0 ${g.w} ${g.h}`} aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      <defs>
        <marker id={`${id}-o`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1 1 L8 5 L1 9" fill="none" stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
        <marker id={`${id}-b`} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1 1 L8 5 L1 9" fill="none" stroke="var(--ink-3)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
      </defs>
      <path className="loop-out" d={out} markerEnd={`url(#${id}-o)`} />
      <path className="loop-back" d={back} markerEnd={`url(#${id}-b)`} />
      {outMoving && !still && (
        <circle r="5" className="loop-dot">
          <animateMotion dur="2.6s" repeatCount="indefinite" path={out} />
        </circle>
      )}
      {inMoving && !still && (
        <circle r="5" className="loop-dot loop-dot-in">
          <animateMotion dur="2.6s" repeatCount="indefinite" path={back} />
        </circle>
      )}
    </svg>
  );
}

function SplitBar({ parts, percent = false }: { parts: { value: string; label: string; tone: 1 | 2 | 3 }[]; percent?: boolean }): ReactNode {
  const total = parts.reduce((sum, { value }) => sum + Number(value), 0);
  return (
    <>
      <div className="split-bar" style={{ gridTemplateColumns: parts.map(({ value }) => `${total > 0 ? Number(value) : 1}fr`).join(" ") }}>
        {parts.map(({ label, tone }) => (
          <span key={label} className={`tone-${tone}`} />
        ))}
      </div>
      <div className="split-key">
        {parts.map(({ value, label, tone }) => (
          <span key={label}>
            <i className={`tone-${tone}`} />
            {percent ? `${value}%` : money(value)} {label}
          </span>
        ))}
      </div>
    </>
  );
}

function OutChip({ item }: { item: TransferActivity | undefined }): ReactNode {
  if (!item)
    return (
      <div className="chip chip-out">
        <div className="line">
          <Send className="i" aria-hidden="true" />
          <b>Pay anyone in USDC</b>
        </div>
        <div className="muted">From cash first, then credit against what you hold</div>
      </div>
    );
  const took = between(item.timeline, "SOURCE_SUBMITTING", "DELIVERY_CONFIRMED");
  return (
    <div className="chip chip-out">
      <div className="line">
        <Send className="i" aria-hidden="true" />
        <b>Paid {money(item.delivered ?? item.sent ?? "0")} USDC to {item.chain?.name ?? "another chain"}</b>
      </div>
      <div className="line">
        <TransferPill state={item.state} direction="out" />
        {took !== null && item.funds === "delivered" && <span className="muted">in {seconds(took)}</span>}
      </div>
    </div>
  );
}

function InChip({ item, rule }: { item: TransferActivity | undefined; rule: Rule | null }): ReactNode {
  if (!item || !item.allocation) {
    return (
      <div className="chip chip-in">
        <div className="line">
          <ArrowDownLeft className="i" aria-hidden="true" />
          <b>{item ? `Getting ${money(item.sent ?? "0")} USDC` : "Income from your clients comes back here"}</b>
          {item && <TransferPill state={item.state} direction="in" />}
        </div>
        {rule ? (
          <SplitBar
            parts={[
              { value: String(rule.repayBps / 100), label: "repays", tone: 1 },
              { value: String(rule.reserveBps / 100), label: "reserve", tone: 2 },
              { value: String((10_000 - rule.repayBps - rule.reserveBps) / 100), label: "to you", tone: 3 },
            ]}
            percent
          />
        ) : (
          <div className="muted">Set a rule to split it between debt, reserve and you</div>
        )}
      </div>
    );
  }
  const { repaid, reserved, released, received } = item.allocation;
  const took = between(item.timeline, "SOURCE_SUBMITTING", "RECONCILED");
  return (
    <div className="chip chip-in">
      <div className="line">
        <ArrowDownLeft className="i" aria-hidden="true" />
        <b>Got paid {money(fromUnits(received, 7))} USDC</b>
        {took !== null && <span className="muted">in {seconds(took)}</span>}
      </div>
      <SplitBar
        parts={[
          { value: fromUnits(repaid, 7), label: "repaid", tone: 1 },
          { value: fromUnits(reserved, 7), label: "reserved", tone: 2 },
          { value: fromUnits(released, 7), label: "to you", tone: 3 },
        ]}
      />
    </div>
  );
}

export function RouteLoop({ activity, rule, inTransit }: { activity: ActivityItem[]; rule: Rule | null; inTransit: { out: string; in: string } }): ReactNode {
  const payments = activity.filter(isTransfer);
  const lastOut = payments.find(({ direction }) => direction === "out");
  const lastIn = payments.find(({ direction }) => direction === "in");
  const outMoving = Number(inTransit.out) > 0;
  const inMoving = Number(inTransit.in) > 0;
  const far = payments[0]?.chain ?? null;
  const farLogo = far && chainLogo(far.key);
  return (
    <figure className="loop-box" aria-label="Payments go out from your vault to the chain your recipient uses, and income comes back and repays the debt.">
      <div className="loop">
      <div className="loop-wide">
        <Route g={WIDE} outMoving={outMoving} inMoving={inMoving} id="wide" />
      </div>
      <div className="loop-compact">
        <Route g={COMPACT} outMoving={outMoving} inMoving={inMoving} id="compact" />
      </div>
      <div className="loop-node loop-node-l">
        <span className="disc">
          <Logo name="stellar" size={22} decorative />
          <span>Your vault</span>
        </span>
      </div>
      <div className="loop-node loop-node-r">
        <span className="disc">
          {farLogo && <Logo name={farLogo} size={20} decorative />}
          <span>{far ? far.name.replace(/ Sepolia$/, "") : "Other chains"}</span>
        </span>
      </div>
      <span className="loop-via">
        <Logo name="circle" size={18} decorative />
        Circle CCTP
      </span>
      <OutChip item={lastOut} />
      <InChip item={lastIn} rule={rule} />
      </div>
    </figure>
  );
}
