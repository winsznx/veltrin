// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";
import "./bits.css";

const DURATION = 380;

const easeOutCubic = (t: number): number => 1 - (1 - t) ** 3;

/**
 * A figure that tweens from its previous value whenever `value` changes. The first render shows the value as is.
 * React renders the final text; the tween takes the text node over until it lands on that same text.
 */
export function CountUp({ value, decimals, className }: { value: number; decimals: number; className?: string }): ReactNode {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  const reduced = useReducedMotion();
  const format = useMemo(
    () => new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    [decimals],
  );

  useLayoutEffect(() => {
    const node = ref.current;
    const from = shown.current;
    if (!node) return;
    if (reduced || from === value) {
      shown.current = value;
      node.textContent = format.format(value);
      return;
    }
    const begin = performance.now();
    let raf = 0;
    const step = (now: number): void => {
      const t = Math.min(1, (now - begin) / DURATION);
      shown.current = t >= 1 ? value : from + (value - from) * easeOutCubic(t);
      node.textContent = format.format(shown.current);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    step(begin);
    return () => cancelAnimationFrame(raf);
  }, [value, reduced, format]);

  return (
    <span ref={ref} className={className ? `count-up ${className}` : "count-up"}>
      {format.format(value)}
    </span>
  );
}
