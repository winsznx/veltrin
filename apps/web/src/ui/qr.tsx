import { create } from "qrcode";
import { useMemo, type ReactNode } from "react";

const QUIET = 2;

/** A QR code drawn as one path. It stays dark on light in both themes, because scanners need that contrast. */
export function Qr({ value, size = 168, label }: { value: string; size?: number; label: string }): ReactNode {
  const { path, cells } = useMemo(() => {
    const { modules } = create(value, { errorCorrectionLevel: "M" });
    let d = "";
    for (let row = 0; row < modules.size; row++) {
      for (let column = 0; column < modules.size; column++) {
        if (modules.data[row * modules.size + column]) d += `M${column + QUIET} ${row + QUIET}h1v1h-1z`;
      }
    }
    return { path: d, cells: modules.size + QUIET * 2 };
  }, [value]);
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${cells} ${cells}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={cells} height={cells} fill="#FFFFFF" />
      <path d={path} fill="#0D1017" />
    </svg>
  );
}
