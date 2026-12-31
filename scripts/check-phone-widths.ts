/**
 * Loads every page of the built web app at six phone widths, 320 to 430 px, and fails when any page is
 * wider than the screen, naming the elements that reach past it. At 390 px, with a home indicator's
 * bottom inset, it also checks each app page's tab bar: on the bottom edge, its tabs clear of the inset,
 * opaque, and the page's last line scrolling clear of it. A second pass at 320 px holds every API answer
 * back and checks what each page shows while it loads. The API answers from the fixtures in
 * scripts/phone-widths/, recorded from the live API, and every host but the font's is refused, so the
 * check runs the same in CI as on a laptop.
 *
 *   pnpm --filter @veltrin/web build && pnpm check:widths
 */
import { readFileSync } from "node:fs";
import type { Route } from "playwright-core";
import { cachedFont, launchChrome, measure, phoneContext, restoreSession, settle, settleLoading } from "./phone-widths/browser.ts";
import { FONT_HOSTS, LOCAL_API, PHONE_WIDTHS, ROUTER, fixtureKey, phonePages, readFixtures, storedSession, unchecked } from "./phone-widths/pages.ts";
import { serveDist } from "./phone-widths/serve.ts";
import { HOME_INDICATOR, clearance, measureTabBar, setBottomInset, tabBarProblems } from "./phone-widths/tab-bar.ts";

/** The width the tab bar is checked at, an iPhone's. */
const TAB_WIDTH = 390;
/** The width loading states are checked at. A placeholder of a fixed width overflows here first. */
const LOADING_WIDTH = 320;

const fixtures = readFixtures();
const pages = phonePages(fixtures.ids);
const missing = unchecked(readFileSync(ROUTER, "utf8"), pages);
if (missing.length > 0) throw new Error(`router.tsx declares ${missing.join(", ")}, which scripts/phone-widths/pages.ts doesn't open`);

const { origin, server } = await serveDist();
const browser = await launchChrome();
const unanswered = new Set<string>();
const refused = new Set<string>();
const failures: string[] = [];
const fits = new Map<number, number>();
const barFailures: string[] = [];
let barPages = 0;
let loadingFits = 0;
const gaps: { gap: number; page: string }[] = [];

async function answer(route: Route): Promise<void> {
  const url = new URL(route.request().url());
  if (url.origin === origin) return route.continue();
  if (FONT_HOSTS.some((host) => url.hostname === host)) return cachedFont(route);
  if (url.origin !== LOCAL_API) {
    refused.add(url.host);
    return route.abort();
  }
  const key = fixtureKey(route.request().method(), url);
  const fixture = fixtures.responses[key];
  if (fixture) return route.fulfill({ status: fixture.status, contentType: fixture.contentType, body: fixture.body });
  unanswered.add(key);
  return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not recorded" }) });
}

async function check(width: number): Promise<void> {
  for (const page of pages) {
    const context = await phoneContext(browser, width);
    try {
      await context.route("**/*", answer);
      const tab = await context.newPage();
      if (width === TAB_WIDTH) await setBottomInset(tab, HOME_INDICATOR);
      const stored = storedSession(page.viewer, fixtures.owner);
      if (stored) await restoreSession(tab, stored);
      await settle(tab, `${origin}${page.url}`);
      const name = `${page.url}${page.viewer === "none" ? "" : ` as the ${page.viewer} viewer`}`;
      const { scrollWidth, offenders } = await measure(tab);
      if (scrollWidth > width) failures.push([`${name} at ${width} px is ${scrollWidth} px wide:`, ...offenders.map((line) => `  ${line}`)].join("\n"));
      else fits.set(width, (fits.get(width) ?? 0) + 1);
      const bar = width === TAB_WIDTH ? await measureTabBar(tab) : null;
      if (bar) {
        barPages += 1;
        const problems = tabBarProblems(bar, HOME_INDICATOR);
        if (problems.length > 0) barFailures.push([`${name} at ${width} px:`, ...problems.map((line) => `  ${line}`)].join("\n"));
        const gap = clearance(bar);
        if (gap !== null) gaps.push({ gap, page: name });
      }
    } finally {
      await context.close();
    }
  }
}

async function checkLoading(): Promise<void> {
  for (const page of pages) {
    const context = await phoneContext(browser, LOADING_WIDTH);
    try {
      await context.route("**/*", (route) => (new URL(route.request().url()).origin === LOCAL_API ? undefined : answer(route)));
      const tab = await context.newPage();
      const stored = storedSession(page.viewer, fixtures.owner);
      if (stored) await restoreSession(tab, stored);
      await settleLoading(tab, `${origin}${page.url}`);
      const { scrollWidth, offenders } = await measure(tab);
      if (scrollWidth > LOADING_WIDTH) failures.push([`${page.url} while it loads at ${LOADING_WIDTH} px is ${scrollWidth} px wide:`, ...offenders.map((line) => `  ${line}`)].join("\n"));
      else loadingFits += 1;
    } finally {
      await context.close();
    }
  }
}

const started = Date.now();
try {
  await Promise.all([...PHONE_WIDTHS.map(check), checkLoading()]);
} finally {
  await browser.close();
  server.close();
}

console.log(`${pages.length} pages at ${PHONE_WIDTHS.join(", ")} px, API answers recorded ${fixtures.recordedAt}, in ${Math.round((Date.now() - started) / 1000)} s`);
for (const width of PHONE_WIDTHS) console.log(`  ${width} px: ${fits.get(width) ?? 0} of ${pages.length} pages fit`);
console.log(`  ${LOADING_WIDTH} px with no API answer yet: ${loadingFits} of ${pages.length} pages fit`);
const [tightest] = gaps.toSorted((a, b) => a.gap - b.gap);
console.log(
  `  ${TAB_WIDTH} px with a ${HOME_INDICATOR} px bottom inset: the tab bar fits on ${barPages - barFailures.length} of ${barPages} app pages${tightest ? `, and the closest last line ends ${tightest.gap} px above it, on ${tightest.page}` : ""}`,
);
if (refused.size > 0) console.log(`refused requests to ${[...refused].sort().join(", ")}`);
if (unanswered.size > 0) {
  console.error(`no recorded answer for ${[...unanswered].sort().join(", ")}. Run pnpm record:widths and commit the fixtures.`);
  process.exitCode = 1;
}
if (failures.length > 0) {
  console.error(`\n${failures.length} pages are wider than the screen:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
if (barFailures.length > 0) {
  console.error(`\n${barFailures.length} app pages have a tab bar that doesn't fit:\n${barFailures.join("\n")}`);
  process.exitCode = 1;
}
if (barPages === 0) {
  console.error("\nno app page showed a tab bar at 390 px, so the tab bar wasn't checked");
  process.exitCode = 1;
}
