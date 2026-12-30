import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setTheme, themePreference } from "./theme.ts";

const root = { dataset: {} as { theme?: string } };
const held = new Map<string, string>();
const GLOBALS = {
  document: { documentElement: root },
  localStorage: { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) },
  matchMedia: () => ({ matches: true }),
};

beforeEach(() => {
  held.clear();
  for (const [name, value] of Object.entries(GLOBALS)) Object.defineProperty(globalThis, name, { value, configurable: true });
});
afterEach(() => {
  for (const name of Object.keys(GLOBALS)) Reflect.deleteProperty(globalThis, name);
});

test("a picked theme is shown and remembered", () => {
  // #when light is picked on a dark system
  setTheme("light");
  // #then it's on the page and saved
  assert.deepEqual([root.dataset.theme, themePreference()], ["light", "light"]);
});

test("going back to the system's theme forgets the pick", () => {
  // #given a pick
  setTheme("light");
  // #when the system's is chosen, which is dark here
  setTheme("system");
  // #then the page follows it
  assert.deepEqual([root.dataset.theme, themePreference()], ["dark", "system"]);
});

test("a stored theme nobody knows reads as the system's", () => {
  // #given an old or damaged value
  held.set("veltrin.theme", "sepia");
  // #then there's no pick
  assert.equal(themePreference(), "system");
});
