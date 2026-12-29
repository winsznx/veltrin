import { useEffect, type RefObject } from "react";
import { useLocation } from "react-router";
import { STILL_MS, settledGap, takesTyping, toolbarGap } from "../lib/toolbar-gap.ts";

const GAP = "--toolbar-gap";
/** How long after a route change Safari may still be moving its toolbar, so the gap is read on every frame until then. */
const SETTLE_MS = 600;

/**
 * Keeps `--toolbar-gap` on the root at how much of the layout viewport's bottom a browser toolbar
 * covers, on every page and after every route change. `probe` is an empty element fixed at
 * `bottom: 0`, so it lands wherever the tab bar would. `readout`, when shown, gets the numbers. A scroll,
 * a viewport change or a touch counts as movement, and the bar only lifts once STILL_MS has passed since.
 */
export function useToolbarGap(probe: RefObject<HTMLElement | null>, readout: RefObject<HTMLElement | null>): void {
  const { pathname } = useLocation();

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(GAP);
    },
    [],
  );

  useEffect(() => {
    const viewport = window.visualViewport;
    const element = probe.current;
    if (!viewport || !element) return;
    const root = document.documentElement;
    let movedAt = 0;
    let touching = false;
    const read = () => {
      const layoutBottom = element.getBoundingClientRect().top;
      const measured = toolbarGap({ layoutBottom, visualTop: viewport.offsetTop, visualHeight: viewport.height, scale: viewport.scale, typing: takesTyping(document.activeElement) });
      const showing = Number.parseFloat(root.style.getPropertyValue(GAP)) || 0;
      const gap = settledGap(measured, showing, !touching && performance.now() - movedAt >= STILL_MS);
      const value = `${gap}px`;
      if (root.style.getPropertyValue(GAP) !== value) root.style.setProperty(GAP, value);
      if (readout.current)
        readout.current.textContent = `bottom ${Math.round(layoutBottom)}, on screen ${Math.round(viewport.offsetTop + viewport.height)}, inner ${window.innerHeight}, lift ${gap}`;
    };
    let pending = 0;
    const soon = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(read);
    };
    let stillTimer = 0;
    const moved = () => {
      movedAt = performance.now();
      clearTimeout(stillTimer);
      stillTimer = window.setTimeout(soon, STILL_MS);
      soon();
    };
    const touched = (event: TouchEvent) => {
      touching = event.touches.length > 0;
      moved();
    };
    const settledAt = performance.now() + SETTLE_MS;
    let settling = 0;
    const settle = () => {
      read();
      if (performance.now() < settledAt) settling = requestAnimationFrame(settle);
    };
    moved();
    settle();
    const passive = { passive: true };
    viewport.addEventListener("resize", moved);
    viewport.addEventListener("scroll", moved);
    window.addEventListener("scroll", moved, passive);
    window.addEventListener("touchstart", touched, passive);
    window.addEventListener("touchend", touched, passive);
    window.addEventListener("touchcancel", touched, passive);
    document.addEventListener("focusin", soon);
    document.addEventListener("focusout", soon);
    return () => {
      cancelAnimationFrame(pending);
      cancelAnimationFrame(settling);
      clearTimeout(stillTimer);
      viewport.removeEventListener("resize", moved);
      viewport.removeEventListener("scroll", moved);
      window.removeEventListener("scroll", moved);
      window.removeEventListener("touchstart", touched);
      window.removeEventListener("touchend", touched);
      window.removeEventListener("touchcancel", touched);
      document.removeEventListener("focusin", soon);
      document.removeEventListener("focusout", soon);
    };
  }, [probe, readout, pathname]);
}
