import assert from "node:assert/strict";
import { test } from "node:test";
import { paletteItems, searchPalette, type PaletteItem } from "./palette-items.ts";
import { PLACES } from "./places.ts";

const VAULT = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";
const labels = (items: PaletteItem[]): string[] => items.map(({ label }) => label);

test("every place in the navigation can be reached from the palette", () => {
  // #given the palette's items for anyone
  const items = paletteItems({ theme: "light", vault: null, viewer: "none" });
  // #when the pages are listed by address
  const pages = new Set(items.flatMap((item) => (item.kind === "page" ? [item.to] : [])));
  // #then each place's address is among them
  assert.deepEqual(PLACES.filter(({ to }) => !pages.has(to)), []);
});

test("the actions follow who's looking", () => {
  // #given someone with no wallet and no vault, and an owner with a vault
  const nobody = paletteItems({ theme: "light", vault: null, viewer: "none" });
  const owner = paletteItems({ theme: "dark", vault: VAULT, viewer: "owner" });
  // #when their actions are listed
  const actions = (items: PaletteItem[]): string[] => labels(items.filter(({ kind }) => kind === "action"));
  // #then each sees only what they can do, and the theme action names the other theme
  assert.deepEqual(actions(nobody), ["Switch to dark theme", "Connect wallet", "Watch the demo vault"]);
  assert.deepEqual(actions(owner), ["Receive USDC", "Copy vault address", "Switch to light theme", "Disconnect wallet"]);
});

test("an empty query lists everything in order", () => {
  // #given the palette's items
  const items = paletteItems({ theme: "light", vault: VAULT, viewer: "demo" });
  // #when nothing is typed
  // #then every item shows, as listed
  assert.deepEqual(searchPalette(items, "   "), items);
});

test("every word of the query has to match somewhere", () => {
  // #given the palette's items
  const items = paletteItems({ theme: "light", vault: VAULT, viewer: "demo" });
  // #when the query has two words that only one item carries
  // #then only that item is left
  assert.deepEqual(labels(searchPalette(items, "new INVOICE")), ["New invoice"]);
  assert.deepEqual(searchPalette(items, "invoice mortgage"), []);
});

test("a label that starts with the query comes before a match in the description", () => {
  // #given the palette's items
  const items = paletteItems({ theme: "light", vault: VAULT, viewer: "demo" });
  // #when the query is a word some labels start with and others only mention
  const found = labels(searchPalette(items, "pay"));
  // #then the labels that start with it lead, then labels with a word starting with it
  assert.deepEqual(found.slice(0, 2), ["Pay someone", "Scheduled payments"]);
});
