import { CircleAlert, RefreshCw, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { ApiError } from "../lib/api.ts";

/** A grey box the size of what will replace it, so the layout doesn't move when data lands. */
export function Skeleton({ width, height = 14, radius, style, className = "" }: { width?: number | string; height?: number | string; radius?: number; style?: CSSProperties; className?: string }): ReactNode {
  return <span className={`sk ${className}`} aria-hidden="true" style={{ width, height, borderRadius: radius, ...style }} />;
}

export function Loading({ label, children }: { label: string; children: ReactNode }): ReactNode {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, actions }: { icon: LucideIcon; title: string; children?: ReactNode; actions?: ReactNode }): ReactNode {
  return (
    <div className="state">
      <span className="state-icon">
        <Icon className="i" aria-hidden="true" />
      </span>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

function describe(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong while reading this.";
}

/** What failed, in the API's own words, and the one thing to try. */
export function ErrorState({ title = "This didn't load", error, retry }: { title?: string; error: unknown; retry?: () => void }): ReactNode {
  return (
    <div className="state state-warn" role="alert">
      <span className="state-icon">
        <CircleAlert className="i" aria-hidden="true" />
      </span>
      <h2>{title}</h2>
      <p>{describe(error)}</p>
      {retry && (
        <div className="actions">
          <button type="button" className="btn btn-quiet btn-sm" onClick={retry}>
            <RefreshCw className="i" aria-hidden="true" />
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

export function InlineError({ children }: { children: ReactNode }): ReactNode {
  return (
    <p className="error-text" role="alert">
      <CircleAlert className="i" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
