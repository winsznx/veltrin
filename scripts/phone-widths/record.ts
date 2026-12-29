/**
 * Records what the live API answers for every page the phone width check opens, so the check runs on
 * real data, the demo vault's and the newest passkey starter gate's account, with no network. Reads
 * only, one at a time and spaced out, well under the API's per-address read limit. Rerun it when a page
 * starts asking the API for something new.
 *
 *   pnpm --filter @veltrin/web build && pnpm record:widths
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Route } from "playwright-core";
import { cachedFont, launchChrome, phoneContext, restoreSession, settle } from "./browser.ts";
import { FIXTURES, FONT_HOSTS, LIVE_API, LOCAL_API, fixtureKey, phonePages, storedSession, type Fixture, type Fixtures, type PageIds, type PasskeyOwner } from "./pages.ts";
import { serveDist } from "./serve.ts";

const SPACING_MS = 700;
const PASSKEYS = new URL("../../evidence/passkeys/", import.meta.url);
const responses: Record<string, Fixture> = {};
let lastLive = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Asks the live API once per method, path and query, one request at a time. */
function live(method: string, url: URL): Promise<Fixture> {
  const key = fixtureKey(method, url);
  const known = responses[key];
  if (known) return Promise.resolve(known);
  const next = queue.then(async () => {
    const cached = responses[key];
    if (cached) return cached;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, lastLive + SPACING_MS - Date.now())));
    lastLive = Date.now();
    const response = await fetch(`${LIVE_API}${url.pathname}${url.search}`, { method, headers: { accept: "application/json" } });
    const fixture = { status: response.status, contentType: response.headers.get("content-type") ?? "application/json", body: await response.text() };
    if (response.status === 429) throw new Error(`the API rate limited ${key}: wait a minute and record again`);
    responses[key] = fixture;
    return fixture;
  });
  queue = Promise.allSettled([next]);
  return next;
}

async function liveJson<T>(path: string): Promise<T> {
  const fixture = await live("GET", new URL(path, LIVE_API));
  if (fixture.status !== 200) throw new Error(`GET ${path} answered ${fixture.status}`);
  return JSON.parse(fixture.body) as T;
}

interface Item {
  kind: string;
  id: string;
  direction?: "in" | "out";
  state?: string;
  allocation?: unknown;
}

interface Rules {
  rules: { signers: { kind: string; publicKey?: string; credentialId?: string }[] }[];
}

/** The account the newest passkey starter gate made, with the passkey its first rule names. */
async function passkeyOwner(): Promise<{ owner: PasskeyOwner; vault: string }> {
  const newest = readdirSync(PASSKEYS).filter((name) => name.startsWith("passkey-starter-")).sort().at(-1);
  if (!newest) throw new Error("no passkey starter gate has been recorded");
  const record = JSON.parse(readFileSync(new URL(newest, PASSKEYS), "utf8")) as { smartAccount: { address: string }; vault: { address: string } };
  const { rules } = await liveJson<Rules>(`/accounts/${record.smartAccount.address}/rules`);
  const signer = rules[0]?.signers.find(({ kind }) => kind === "passkey");
  if (!signer?.publicKey || !signer.credentialId) throw new Error(`${record.smartAccount.address} has no passkey on its first rule`);
  return { owner: { account: record.smartAccount.address, passkey: { credentialId: signer.credentialId, publicKey: signer.publicKey } }, vault: record.vault.address };
}

/** The vault's newest delivered payment out, its newest split income, and an open invoice if it has one. */
async function pickIds(vault: string): Promise<PageIds> {
  const activity = await liveJson<Item[]>(`/vaults/${vault}/activity`);
  const invoices = await liveJson<{ id: string; status: string }[]>(`/vaults/${vault}/invoices`);
  const payout = activity.find((item) => item.kind === "transfer" && item.direction === "out" && item.state === "RECONCILED");
  const income = activity.find((item) => item.kind === "transfer" && item.direction === "in" && item.allocation);
  const invoice = invoices.find(({ status }) => status === "open") ?? invoices[0];
  if (!payout || !income || !invoice) throw new Error(`${vault} has no delivered payout, split income or invoice to open`);
  return { payout: payout.id, income: income.id, invoice: invoice.id };
}

const { owner, vault } = await passkeyOwner();
const ids = await pickIds(vault);
const { origin, server } = await serveDist();
const browser = await launchChrome();
const refused = new Set<string>();

async function answer(route: Route): Promise<void> {
  const url = new URL(route.request().url());
  if (url.origin === origin) return route.continue();
  if (FONT_HOSTS.some((host) => url.hostname === host)) return cachedFont(route);
  if (url.origin !== LOCAL_API) {
    refused.add(url.host);
    return route.abort();
  }
  const fixture = await live(route.request().method(), url);
  return route.fulfill({ status: fixture.status, contentType: fixture.contentType, body: fixture.body });
}

try {
  for (const page of phonePages(ids)) {
    const context = await phoneContext(browser, 390);
    await context.route("**/*", answer);
    const tab = await context.newPage();
    const stored = storedSession(page.viewer, owner);
    if (stored) await restoreSession(tab, stored);
    await settle(tab, `${origin}${page.url}`);
    console.log(`recorded ${page.url} for ${page.viewer === "none" ? "anyone" : `the ${page.viewer} viewer`}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const fixtures: Fixtures = { recordedAt: new Date().toISOString(), from: LIVE_API, ids, owner, responses: Object.fromEntries(Object.entries(responses).sort(([a], [b]) => a.localeCompare(b))) };
writeFileSync(FIXTURES, `${JSON.stringify(fixtures, null, 2)}\n`);
console.log(`saved ${Object.keys(responses).length} answers to ${FIXTURES.pathname}`);
if (refused.size > 0) console.log(`refused, as the check will: ${[...refused].sort().join(", ")}`);
