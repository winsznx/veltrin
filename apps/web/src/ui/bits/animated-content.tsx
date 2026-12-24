// Adapted from React Bits (https://reactbits.dev), Copyright (c) 2026 David Haz, MIT + Commons Clause. See THIRD_PARTY_NOTICES.md.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";

const DURATION = 360;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const HIDDEN: Keyframe = { opacity: 0, transform: "translateY(16px)" };

/**
 * Rises in once, the first time it scrolls into view. Content that is already on screen at mount, or that
 * renders before JS runs, is never hidden. `delay` is in seconds.
 */
export function AnimatedContent({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const settled = useRef(false);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || reduced || settled.current) return;
    if (node.getBoundingClientRect().top < window.innerHeight) {
      settled.current = true;
      return;
    }
    const show = (): void => {
      node.style.opacity = "";
      node.style.transform = "";
    };
    node.style.opacity = "0";
    node.style.transform = "translateY(16px)";
    let entrance: Animation | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        settled.current = true;
        entrance = node.animate([HIDDEN, { opacity: 1, transform: "none" }], { duration: DURATION, delay: delay * 1000, easing: EASE, fill: "backwards" });
        show();
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      entrance?.cancel();
      show();
    };
  }, [reduced, delay]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
