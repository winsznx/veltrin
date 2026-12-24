// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import type { ReactNode } from "react";
import "./bits.css";

type Spot = { x: string; y: string };

const DEFAULT_SPOT: Spot = { x: "20%", y: "0%" };
const SIZE = 240;
const COLOR = "var(--signal)";

/** A smooth radial falloff built from many stops, so the soft edge doesn't band on dark surfaces. */
function falloff(softness: number): string {
  const core = (1 - softness) ** 1.5 * 0.85;
  const stop = (alpha: number, at: number): string =>
    `color-mix(in srgb, ${COLOR} ${(alpha * 100).toFixed(2)}%, transparent) ${(at * 100).toFixed(2)}%`;
  const stops = [stop(1, 0)];
  for (let i = 0; i <= 14; i++) {
    const t = core + ((1 - core) * i) / 14;
    const g = (t - core) / (1 - core);
    const smooth = 1 - g * g * (3 - 2 * g);
    const glow = Math.exp(-4.6 * g * g) * (1 - g ** 6);
    stops.push(stop(smooth + (glow - smooth) * softness, t));
  }
  return stops.join(", ");
}

const FILL = falloff(0.7);
const RIM = falloff(1);

/** A card lit by one fixed, soft highlight at `spot`. It does not follow the pointer. */
export function SpotlightCard({ children, className, spot = DEFAULT_SPOT }: { children: ReactNode; className?: string; spot?: Spot }): ReactNode {
  const at = `${spot.x} ${spot.y}`;
  return (
    <div className={className ? `spotlight-card ${className}` : "spotlight-card"}>
      <span className="spotlight-card-light" style={{ background: `radial-gradient(circle ${SIZE}px at ${at}, ${FILL})` }} aria-hidden="true" />
      {children}
      <span className="spotlight-card-rim" style={{ background: `radial-gradient(circle ${SIZE * 0.6}px at ${at}, ${RIM})` }} aria-hidden="true" />
    </div>
  );
}
