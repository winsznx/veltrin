import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DOC_PAGES } from "../../packages/docs/src/manifest.ts";
import { phonePages, ROUTER, storedSession, unchecked } from "./pages.ts";

const IDS = { invoice: "invoice-1", payout: "payout-1", income: "income-1" };

test("every route the router declares is opened by the phone width check", () => {
  // #given the router as the web app builds it
  const router = readFileSync(ROUTER, "utf8");

  // #when its paths are matched against the pages the check opens
  const missing = unchecked(router, phonePages(IDS));

  // #then none is left out
  assert.deepEqual(missing, []);
});

test("a route added to the router is reported until the check opens it", () => {
  // #given a router with one path the page list doesn't open
  const router = `{ path: "/start" }, { path: "/brand-new" }`;

  // #when its paths are matched against the pages the check opens
  const missing = unchecked(router, phonePages(IDS));

  // #then the new path is the one reported
  assert.deepEqual(missing, ["/brand-new"]);
});

test("every docs page is opened once", () => {
  // #given the pages the check opens
  const docs = phonePages(IDS).filter(({ url }) => url === "/docs" || url.startsWith("/docs/"));

  // #when they are counted against the docs manifest
  const urls = new Set(docs.map(({ url }) => url));

  // #then each docs page appears once
  assert.equal(urls.size, DOC_PAGES.length);
});

test("pages with an id open the recorded one", () => {
  // #given the pages the check opens
  const urls = phonePages(IDS).map(({ url }) => url);

  // #when the detail pages are picked out
  const detail = urls.filter((url) => /invoice-1|payout-1|income-1/.test(url));

  // #then each takes the id the recorder chose, the app's once for each viewer
  assert.deepEqual(detail, [
    "/checkout/invoice-1",
    "/receipt/payout-1",
    ...["demo", "passkey"].flatMap(() => ["/app/pay/payout-1", "/app/invoices/invoice-1", "/app/activity/income-1"]),
  ]);
});

test("app pages open for the demo watcher and for the passkey owner alike", () => {
  // #given the pages the check opens
  const app = phonePages(IDS).filter(({ url }) => url.startsWith("/app"));

  // #when they are split by viewer
  const demo = app.filter(({ viewer }) => viewer === "demo").map(({ url }) => url);
  const passkey = app.filter(({ viewer }) => viewer === "passkey").map(({ url }) => url);

  // #then each viewer opens the same pages
  assert.deepEqual(passkey, demo);
});

test("a passkey owner is stored the way /start leaves it", () => {
  // #given a passkey account
  const owner = { account: "CACCOUNT", passkey: { credentialId: "credential", publicKey: "key" } };

  // #when its session is written
  const stored = storedSession("passkey", owner);

  // #then it is an owner signed in with that passkey
  assert.deepEqual(JSON.parse(stored ?? "null"), { kind: "owner", account: "CACCOUNT", wallet: { id: "passkey", name: "Passkey", icon: "" }, passkey: owner.passkey });
});
