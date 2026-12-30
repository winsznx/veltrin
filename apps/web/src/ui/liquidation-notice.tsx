import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { Position } from "../lib/api.ts";
import { liquidationWarning } from "../lib/liquidation.ts";

/** Warns that a liquidation is near or running, and says what the owner can do, or nothing while health is above the floor. */
export function LiquidationNotice({ position, className }: { position: Position; className: string }): ReactNode {
  const warning = liquidationWarning(position);
  if (!warning) return null;
  return (
    <div className={`notice notice-warn ${className}`} role="alert">
      <TriangleAlert className="i" aria-hidden="true" />
      <div>
        <b>{warning.title}</b>
        <p>{warning.body}</p>
      </div>
    </div>
  );
}
