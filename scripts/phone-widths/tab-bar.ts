/**
 * The app's bottom tab bar on a phone, measured with the page scrolled to its end: whether the bar sits on
 * the screen's bottom edge, keeps its labels out of the home indicator's inset, hides what scrolls under
 * it, and lets the page's last line scroll clear of it.
 */
import type { Page } from "playwright-core";

/** The bottom inset an iPhone without a home button reports for its home indicator, in CSS pixels. */
export const HOME_INDICATOR = 34;

export interface TabBarFit {
  /** The visible height of the page. */
  viewport: number;
  barTop: number;
  barBottom: number;
  /** Where the lowest tab ends, its label included. */
  tabsBottom: number;
  /** The bar's background alpha: 1 hides whatever scrolls under it. */
  alpha: number;
  /** The page's lowest line of text or control once scrolled to the end, if it has one. */
  last: { bottom: number; text: string } | null;
}

/** Gives the page a bottom safe-area inset, as a phone with a home indicator does. */
export async function setBottomInset(page: Page, inset: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: inset, bottomMax: inset } });
}

/** The tab bar and the page's last line with the page scrolled to its end, or null when the page shows no tab bar. */
export async function measureTabBar(page: Page): Promise<TabBarFit | null> {
  return page.evaluate(async () => {
    const bar = document.querySelector(".tabs");
    if (!bar || getComputedStyle(bar).display === "none") return null;
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pinned = (element: Element): boolean => {
      for (let node: Element | null = element; node; node = node.parentElement) {
        const { position } = getComputedStyle(node);
        if (position === "fixed" || position === "sticky") return true;
      }
      return false;
    };
    const ownText = (element: Element): boolean => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "");
    const controls = new Set(["IMG", "svg", "CANVAS", "INPUT", "BUTTON", "SELECT", "TEXTAREA"]);
    let last: { bottom: number; text: string } | null = null;
    for (const element of document.querySelectorAll("main *")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || pinned(element) || !(ownText(element) || controls.has(element.tagName))) continue;
      if (!last || box.bottom > last.bottom) last = { bottom: box.bottom, text: (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40) };
    }
    const box = bar.getBoundingClientRect();
    const tabsBottom = Math.max(...[...bar.querySelectorAll("a, button")].map((tab) => tab.getBoundingClientRect().bottom));
    const probe = document.createElement("span");
    probe.style.color = getComputedStyle(bar).backgroundColor;
    document.body.append(probe);
    const [, , , alpha = 1] = (getComputedStyle(probe).color.match(/[\d.]+/g) ?? []).map(Number);
    probe.remove();
    return { viewport: window.innerHeight, barTop: box.top, barBottom: box.bottom, tabsBottom, alpha, last };
  });
}

/** What's wrong with the bar on this page, each as a sentence, or nothing. */
export function tabBarProblems(fit: TabBarFit, inset: number): string[] {
  const problems: string[] = [];
  if (Math.abs(fit.barBottom - fit.viewport) > 1) problems.push(`the tab bar ends at ${Math.round(fit.barBottom)} px, off the screen's bottom edge at ${fit.viewport} px`);
  if (fit.tabsBottom > fit.viewport - inset + 0.5) problems.push(`the tabs end at ${Math.round(fit.tabsBottom)} px, inside the ${inset} px home indicator inset that starts at ${fit.viewport - inset} px`);
  if (fit.alpha < 1) problems.push(`the tab bar's background is ${Math.round(fit.alpha * 100)}% opaque, so the page shows through it`);
  if (fit.last && fit.last.bottom > fit.barTop + 0.5) {
    problems.push(`scrolled to the end, its last line ("${fit.last.text}") ends at ${Math.round(fit.last.bottom)} px, behind the tab bar that starts at ${Math.round(fit.barTop)} px`);
  }
  return problems;
}

/** How far the page's last line ends above the bar once scrolled to the end. */
export const clearance = (fit: TabBarFit): number | null => (fit.last ? Math.round(fit.barTop - fit.last.bottom) : null);
