// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";

const BASE_OPACITY = 0.2;
/** Share of the scroll range one word takes to brighten, and the offset between neighbouring words. */
const SPAN = 0.5;
const GAP = 0.05;
/** The reveal starts when the top edge crosses 90% of the viewport and ends when the bottom edge crosses 60%. */
const START = 0.9;
const END = 0.6;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A statement that brightens word by word, scrubbed by scroll. Opacity only; the text is plain for screen readers. */
export function ScrollReveal({ children, as: Tag = "p", className }: { children: string; as?: "p" | "h2"; className?: string }): ReactNode {
  const ref = useRef<HTMLParagraphElement & HTMLHeadingElement>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || reduced) return;
    const words = Array.from(root.querySelectorAll<HTMLElement>(".scroll-reveal-word"));
    const total = SPAN + Math.max(0, words.length - 1) * GAP;
    const painted = words.map(() => -1);
    let raf = 0;

    const paint = (): void => {
      raf = 0;
      const { top, height } = root.getBoundingClientRect();
      const view = window.innerHeight;
      const progress = clamp01((view * START - top) / (view * (START - END) + height));
      words.forEach((word, index) => {
        const t = clamp01((progress * total - index * GAP) / SPAN);
        if (t === painted[index]) return;
        painted[index] = t;
        word.style.opacity = t >= 1 ? "" : (BASE_OPACITY + (1 - BASE_OPACITY) * t).toFixed(3);
      });
    };
    const schedule = (): void => {
      if (!raf) raf = requestAnimationFrame(paint);
    };
    const listen = (on: boolean): void => {
      if (on) {
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule, { passive: true });
      } else {
        window.removeEventListener("scroll", schedule);
        window.removeEventListener("resize", schedule);
      }
    };
    const observer = new IntersectionObserver((entries) => {
      listen(entries.some((entry) => entry.isIntersecting));
      schedule();
    });

    paint();
    observer.observe(root);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      listen(false);
      for (const word of words) word.style.opacity = "";
    };
  }, [children, reduced]);

  return (
    <Tag ref={ref} className={className}>
      {children.split(/(\s+)/).map((part, index) =>
        part.trim() === "" ? (
          part
        ) : (
          <span key={index} className="scroll-reveal-word">
            {part}
          </span>
        ),
      )}
    </Tag>
  );
}
