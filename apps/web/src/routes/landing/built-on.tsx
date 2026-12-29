import AutoScroll from "embla-carousel-auto-scroll";
import useEmblaCarousel from "embla-carousel-react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useReducedMotion } from "../../lib/reduced-motion.ts";
import { BrandWordmark, Logo } from "../../ui/brand.tsx";
import { builtOn, type BuiltOnMark } from "./content.ts";

/**
 * One row that loops by carrying the same items round, so there are no copies for a screen reader to
 * hear twice. Dragging is off: the row only moves on its own, and it stops for reduced motion.
 */
const CAROUSEL: Parameters<typeof useEmblaCarousel>[0] = {
  loop: true,
  dragFree: true,
  watchDrag: false,
  breakpoints: { "(prefers-reduced-motion: reduce)": { active: false } },
};

/**
 * 0.5 px for each 1/60 s step Embla runs whatever the screen's refresh rate, so 30 px a second at every
 * width. Pausing is handled here, so the plugin's own stops are off.
 */
const SCROLL: Parameters<typeof AutoScroll>[0] = { speed: 0.5, startDelay: 0, stopOnInteraction: false, stopOnFocusIn: false, stopOnMouseEnter: false };

/** Why the row is still: a mouse over it or a finger on it, focus on it, or it being off screen. */
type Hold = "pointer" | "focus" | "offscreen";

function MarkName({ mark }: { mark: BuiltOnMark }): ReactNode {
  if (mark.logo === "soroswap") return <BrandWordmark name="soroswap" height={26} />;
  return (
    <span className="lp-mark-name">
      {mark.logo && <Logo name={mark.logo} size={20} decorative />}
      {mark.name}
    </span>
  );
}

/** The networks and protocols the money runs through, each with the one job it does, in a row that keeps moving. */
export function BuiltOn(): ReactNode {
  const reduced = useReducedMotion();
  const [viewport, embla] = useEmblaCarousel(CAROUSEL, [AutoScroll(SCROLL)]);
  const holds = useRef(new Set<Hold>());
  const pause = useMemo(
    () => ({
      hold(reason: Hold): void {
        holds.current.add(reason);
        embla?.plugins().autoScroll?.stop();
      },
      release(reason: Hold): void {
        holds.current.delete(reason);
        if (holds.current.size === 0) embla?.plugins().autoScroll?.play();
      },
    }),
    [embla],
  );

  useEffect(() => {
    if (!embla) return;
    const stillHeld = (): void => {
      if (holds.current.size > 0) embla.plugins().autoScroll?.stop();
    };
    const sight = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? pause.release("offscreen") : pause.hold("offscreen")));
    sight.observe(embla.rootNode());
    embla.on("reInit", stillHeld);
    return () => {
      sight.disconnect();
      embla.off("reInit", stillHeld);
    };
  }, [embla, pause]);

  return (
    <section className="lp-strip" aria-labelledby="built-on">
      <h2 id="built-on" className="lp-strip-title">
        {builtOn.title}
      </h2>
      <div
        className="lp-marquee"
        role="group"
        aria-labelledby="built-on"
        tabIndex={reduced ? undefined : 0}
        onPointerEnter={() => pause.hold("pointer")}
        onPointerLeave={() => pause.release("pointer")}
        onFocus={() => pause.hold("focus")}
        onBlur={() => pause.release("focus")}
      >
        <div ref={viewport} className="lp-marquee-view">
          <ul className="lp-marks">
            {builtOn.marks.map((mark) => (
              <li key={mark.name}>
                <MarkName mark={mark} />
                <small>{mark.role}</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
