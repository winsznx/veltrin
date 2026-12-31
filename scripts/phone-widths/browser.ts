/**
 * Chrome set up as a phone: a touch screen at a given width, the app's session when a page needs one,
 * and a page that has settled, in its own font, before anything is measured.
 */
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright-core";
import { findChrome } from "../../apps/web/scripts/chrome.ts";

export async function launchChrome(): Promise<Browser> {
  const executablePath = findChrome();
  if (!executablePath) throw new Error("this check needs Chrome or Chromium. Install one, or set CHROME_PATH to its executable");
  return chromium.launch({ executablePath });
}

export async function phoneContext(browser: Browser, width: number, colorScheme: "light" | "dark" = "light"): Promise<BrowserContext> {
  return browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme });
}

const fonts = new Map<string, Promise<{ status: number; headers: Record<string, string>; body: Buffer }>>();

/** Fetches each font file once and answers every later page from memory, so a fresh context costs no network. */
export async function cachedFont(route: Route): Promise<void> {
  const url = route.request().url();
  let font = fonts.get(url);
  if (!font) {
    font = route.fetch().then(async (response) => ({ status: response.status(), headers: response.headers(), body: await response.body() }));
    fonts.set(url, font);
  }
  return route.fulfill(await font);
}

/** Opens the page with the session the app would have stored, before any of its code runs. */
export async function restoreSession(page: Page, stored: string): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("veltrin.session", value), stored);
}

/**
 * Loads a page and waits until its requests are done, Switzer is in use, and every animation that ends
 * has ended, up to two seconds.
 */
export async function settle(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "networkidle" });
  await inItsFont(page);
}

/** Loads a page whose API answers never come and waits until its own code has drawn what it shows meanwhile. */
export async function settleLoading(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#root")?.childElementCount && !document.querySelector(".booting"), null, { timeout: 15_000 });
  await inItsFont(page);
}

async function inItsFont(page: Page): Promise<void> {
  await page.waitForFunction(() => [...document.fonts].some((face) => face.family.replaceAll('"', "") === "Switzer" && face.status === "loaded"), null, { timeout: 15_000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const ending = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.race([Promise.allSettled(ending.map((animation) => animation.finished)), new Promise((resolve) => setTimeout(resolve, 2_000))]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

export interface Overflow {
  viewport: number;
  scrollWidth: number;
  /** The outermost elements that reach past either edge of the screen with nothing clipping them. */
  offenders: string[];
}

/**
 * How wide the page is against the screen. The root's overflow-x backstop is turned off first, so the
 * check sees what the backstop would hide.
 */
export async function measure(page: Page): Promise<Overflow> {
  await page.addStyleTag({ content: "html, body { overflow-x: visible !important; }" });
  return page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const clipped = (element: Element): boolean => {
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== "visible") return true;
      }
      return false;
    };
    const wide = [...document.body.querySelectorAll("*")].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > viewport + 0.5 || box.left < -0.5) && !clipped(element);
    });
    const name = (element: Element): string => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${[...element.classList].map((token) => `.${token}`).join("")}`;
    const offenders = wide
      .filter((element) => !element.parentElement || !wide.includes(element.parentElement))
      .map((element) => {
        const box = element.getBoundingClientRect();
        return `${name(element)} spans ${Math.round(box.left)} to ${Math.round(box.right)}, in ${element.parentElement ? name(element.parentElement) : "the page"}`;
      });
    return { viewport, scrollWidth: document.documentElement.scrollWidth, offenders };
  });
}
