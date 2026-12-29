/**
 * How far the phone tab bar lifts so a browser's own toolbar never covers it. A fixed `bottom: 0`
 * sits on the layout viewport's bottom edge, and Safari can leave that edge under its toolbar after
 * an in-app route change from a scrolled page, until the next scroll (WebKit bug 281063). The visual
 * viewport says what's on screen, so the part of the layout viewport below it is what the toolbar covers.
 */

/** How long the viewport must hold still, with no finger on the screen, before the bar lifts. */
export const STILL_MS = 300;

/** One reading, in CSS pixels from the top of the layout viewport. */
export interface ViewportReading {
  /** Where a fixed `bottom: 0` lands. */
  layoutBottom: number;
  /** The visual viewport's offset and height, as `window.visualViewport` gives them. */
  visualTop: number;
  visualHeight: number;
  /** Pinch zoom. Zoomed in, the visual viewport is smaller than the layout viewport on purpose. */
  scale: number;
  /** A field that takes typing has focus, so the on-screen keyboard may be what's covering the bottom. */
  typing: boolean;
}

/** The lift in whole pixels: 0 unless a toolbar covers the bottom of the layout viewport by a pixel or more. */
export function toolbarGap({ layoutBottom, visualTop, visualHeight, scale, typing }: ViewportReading): number {
  if (typing || Math.abs(scale - 1) > 0.01) return 0;
  const covered = layoutBottom - (visualTop + visualHeight);
  return covered < 1 ? 0 : Math.ceil(covered);
}

/**
 * The lift to show, from the one just measured and the one showing. Lowering is always safe, so it
 * happens at once. Raising waits until the viewport has held still with no finger down: while Chrome's
 * address bar slides back in, the visual viewport shrinks a frame at a time before the layout viewport
 * follows, and Chrome keeps fixed bars on the bottom edge itself, so a lift then would float the bar.
 * Safari's stale layout viewport holds still, so it still lifts.
 */
export function settledGap(measured: number, showing: number, still: boolean): number {
  return measured <= showing || still ? measured : showing;
}

const UNTYPED_INPUTS = new Set(["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"]);

/** Whether focus on this element brings up the on-screen keyboard: a text field, a select or anything editable. */
export function takesTyping(element: { tagName: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!element) return false;
  if (element.tagName === "TEXTAREA" || element.tagName === "SELECT") return true;
  if (element.tagName === "INPUT") return !UNTYPED_INPUTS.has(element.type ?? "text");
  return element.isContentEditable === true;
}
