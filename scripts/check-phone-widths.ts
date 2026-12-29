/**
 * Loads every page of the built web app at six phone widths, 320 to 430 px, and fails when any page is
 * wider than the screen, naming the elements that reach past it. The API answers from the fixtures in
 * scripts/phone-widths/, recorded from the live API, and every host but the font's is refused, so the
 * check runs the same in CI as on a laptop.
 *
 *   pnpm --filter @veltrin/web build && pnpm check:widths
 */
import { readFileSync } from "node:fs";
import type { Route } from "playwright-core";
import { cachedFont, launchChrome, measure, phoneContext, restoreSession, settle } from "./phone-widths/browser.ts";
import { FONT_HOSTS, LOCAL_API, PHONE_WIDTHS, ROUTER, fixtureKey, phonePages, readFixtures, storedSession, unchecked } from "./phone-widths/pages.ts";
import { serveDist } from "./phone-widths/serve.ts";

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
      const stored = storedSession(page.viewer, fixtures.owner);
      if (stored) await restoreSession(tab, stored);
      await settle(tab, `${origin}${page.url}`);
      const { scrollWidth, offenders } = await measure(tab);
      if (scrollWidth > width) failures.push([`${page.url}${page.viewer === "none" ? "" : ` as the ${page.viewer} viewer`} at ${width} px is ${scrollWidth} px wide:`, ...offenders.map((line) => `  ${line}`)].join("\n"));
      else fits.set(width, (fits.get(width) ?? 0) + 1);
    } finally {
      await context.close();
    }
  }
}

const started = Date.now();
try {
  await Promise.all(PHONE_WIDTHS.map(check));
} finally {
  await browser.close();
  server.close();
}

console.log(`${pages.length} pages at ${PHONE_WIDTHS.join(", ")} px, API answers recorded ${fixtures.recordedAt}, in ${Math.round((Date.now() - started) / 1000)} s`);
for (const width of PHONE_WIDTHS) console.log(`  ${width} px: ${fits.get(width) ?? 0} of ${pages.length} pages fit`);
if (refused.size > 0) console.log(`refused requests to ${[...refused].sort().join(", ")}`);
if (unanswered.size > 0) {
  console.error(`no recorded answer for ${[...unanswered].sort().join(", ")}. Run pnpm record:widths and commit the fixtures.`);
  process.exitCode = 1;
}
if (failures.length > 0) {
  console.error(`\n${failures.length} pages are wider than the screen:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
