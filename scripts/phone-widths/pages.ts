/**
 * Every page of the web app, as the phone width check loads it: the public pages, each docs page, and
 * the app's pages twice, watching the demo vault and signed in with a passkey. The passkey account is
 * the one the newest passkey starter gate made, so its pages have a payment, income and an invoice on
 * them, and a page with an id in its path opens one of those.
 */
import { readFileSync } from "node:fs";
import { DOC_PAGES, docPath } from "../../packages/docs/src/manifest.ts";

/** The narrowest phone still sold up to the widest, through the sizes most people hold. */
export const PHONE_WIDTHS = [320, 360, 375, 390, 414, 430] as const;

/** Where the web app looks for the API when built with no VITE_API_URL, as CI builds it. */
export const LOCAL_API = "http://localhost:4000";
export const LIVE_API = "https://api.veltrin.xyz";

/** Hosts the pages may reach besides the API: the font, since its metrics decide what fits. */
export const FONT_HOSTS = ["api.fontshare.com", "cdn.fontshare.com"] as const;

export const FIXTURES = new URL("./fixtures.json", import.meta.url);
export const ROUTER = new URL("../../apps/web/src/router.tsx", import.meta.url);

export interface PageIds {
  /** An invoice of the passkey account's vault, opened by /app/invoices/:id and /checkout/:id. */
  invoice: string;
  /** A payment the vault sent, opened by /app/pay/:id and /receipt/:id. */
  payout: string;
  /** Income the vault received, opened by /app/activity/:id. */
  income: string;
}

/** A passkey account as the app stores it once signed in. Both keys are public: they are on the account's first rule. */
export interface PasskeyOwner {
  account: string;
  passkey: { credentialId: string; publicKey: string };
}

/** Who the page is open for: nobody, the demo vault's watcher, or the passkey account's owner. */
export type Viewer = "none" | "demo" | "passkey";

export interface Fixture {
  status: number;
  contentType: string;
  body: string;
}

export interface Fixtures {
  recordedAt: string;
  from: string;
  ids: PageIds;
  owner: PasskeyOwner;
  /** Each API answer by method, path and query, as the live API gave it. */
  responses: Record<string, Fixture>;
}

export interface PhonePage {
  /** The path as router.tsx writes it, so a route the list misses can be found. */
  route: string;
  url: string;
  viewer: Viewer;
}

/** How a fixture is looked up: the request's method, path and query. */
export const fixtureKey = (method: string, url: URL): string => `${method} ${url.pathname}${url.search}`;

export function readFixtures(): Fixtures {
  return JSON.parse(readFileSync(FIXTURES, "utf8")) as Fixtures;
}

/** What the app keeps in localStorage for a viewer, as /demo and /start leave it. */
export function storedSession(viewer: Viewer, owner: PasskeyOwner): string | null {
  if (viewer === "none") return null;
  if (viewer === "demo") return JSON.stringify({ kind: "demo" });
  return JSON.stringify({ kind: "owner", account: owner.account, wallet: { id: "passkey", name: "Passkey", icon: "" }, passkey: owner.passkey });
}

function appPages(ids: PageIds, viewer: Viewer): PhonePage[] {
  const app = (route: string, url = route): PhonePage => ({ route, url, viewer });
  return [
    app("/app/vault/new"),
    app("/app"),
    app("fund", "/app/fund"),
    app("pay", "/app/pay"),
    app("new", "/app/pay/new"),
    app("scheduled", "/app/pay/scheduled"),
    app(":id", `/app/pay/${ids.payout}`),
    app("receive", "/app/receive"),
    app("invoices", "/app/invoices"),
    app("new", "/app/invoices/new"),
    app(":id", `/app/invoices/${ids.invoice}`),
    app("credit", "/app/credit"),
    app("rules", "/app/rules"),
    app("activity", "/app/activity"),
    app(":id", `/app/activity/${ids.income}`),
    app("settings", "/app/settings"),
    app("*", "/app/no-such-page"),
  ];
}

export function phonePages(ids: PageIds): PhonePage[] {
  const open = (route: string, url = route): PhonePage => ({ route, url, viewer: "none" });
  const docs = DOC_PAGES.map(({ slug }) => docPath(slug)).filter((url) => url !== "/docs");
  return [
    open("/"),
    open("/docs"),
    ...docs.map((url) => open(":slug", url)),
    open("/security"),
    open("/about"),
    open("/status"),
    open("/limits"),
    open("/sources"),
    open("/checkout/:id", `/checkout/${ids.invoice}`),
    open("/receipt/:id", `/receipt/${ids.payout}`),
    open("*", "/no-such-page"),
    open("/start"),
    open("/connect"),
    open("/recover"),
    { route: "/demo", url: "/demo", viewer: "none" },
    ...appPages(ids, "demo"),
    ...appPages(ids, "passkey"),
  ];
}

/** Each path router.tsx declares that no page here opens, so a new route can't skip the check. */
export function unchecked(router: string, pages: readonly PhonePage[]): string[] {
  const declared = new Set([...router.matchAll(/\bpath:\s*"([^"]+)"/g)].map(([, route]) => route ?? ""));
  const opened = new Set(pages.map(({ route }) => route));
  return [...declared].filter((route) => !opened.has(route));
}
