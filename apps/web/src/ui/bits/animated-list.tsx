// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";
import "./bits.css";

const DURATION = 320;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const ENTER: Keyframe = { opacity: 0, transform: "translateY(-8px) scale(0.96)" };
const SETTLED: Keyframe = { opacity: 1, transform: "none" };

type AnimatedListProps<T> = {
  items: T[];
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  className?: string;
  label: string;
};

/**
 * A live feed. A new item pops in where it lands; items already shown glide to their new place (FLIP, transform only).
 * Nothing animates on the first render.
 */
export function AnimatedList<T>({ items, getKey, renderItem, className, label }: AnimatedListProps<T>): ReactNode {
  const ref = useRef<HTMLOListElement>(null);
  const reduced = useReducedMotion();
  const tops = useRef<Map<string, number> | null>(null);
  const keys = items.map(getKey);
  const signature = keys.join("\n");

  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const previous = tops.current;
    const next = new Map<string, number>();
    for (const node of Array.from(list.children)) {
      if (!(node instanceof HTMLElement) || node.dataset.key === undefined) continue;
      const top = node.offsetTop;
      next.set(node.dataset.key, top);
      if (!previous || reduced) continue;
      const before = previous.get(node.dataset.key);
      if (before === undefined) {
        node.animate([ENTER, SETTLED], { duration: DURATION, easing: EASE });
      } else if (before !== top) {
        node.animate([{ transform: `translateY(${before - top}px)` }, { transform: "none" }], { duration: DURATION, easing: EASE });
      }
    }
    tops.current = next;
  }, [signature, reduced]);

  return (
    <ol ref={ref} className={className ? `animated-list ${className}` : "animated-list"} aria-label={label} aria-live="polite">
      {items.map((item, index) => (
        <li key={keys[index]} data-key={keys[index]}>
          {renderItem(item)}
        </li>
      ))}
    </ol>
  );
}
