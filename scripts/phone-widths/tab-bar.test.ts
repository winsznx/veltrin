import assert from "node:assert/strict";
import { test } from "node:test";
import { tabBarProblems, type TabBarFit } from "./tab-bar.ts";

const FITS: TabBarFit = { viewport: 844, barTop: 743, barBottom: 844, tabsBottom: 804, alpha: 1, last: { bottom: 700, text: "Open help" } };

test("a bar on the bottom edge, clear of the inset, opaque, with the last line above it has no problems", () => {
  // #given a page whose bar and last line fit
  // #then nothing is reported
  assert.deepEqual(tabBarProblems(FITS, 34), []);
});

test("a bar lifted off the bottom edge is reported", () => {
  // #given a bar that ends 40 px above the screen's bottom
  const fit = { ...FITS, barTop: 703, barBottom: 804 };

  // #then the gap is named
  assert.match(tabBarProblems(fit, 34).join(), /ends at 804 px, off the screen's bottom edge at 844 px/);
});

test("tabs that reach into the home indicator inset are reported", () => {
  // #given labels that end 20 px from the bottom, with a 34 px inset
  const fit = { ...FITS, tabsBottom: 824 };

  // #then the inset is named
  assert.match(tabBarProblems(fit, 34).join(), /inside the 34 px home indicator inset that starts at 810 px/);
});

test("a see-through bar is reported", () => {
  // #given a bar at 86% opacity
  const fit = { ...FITS, alpha: 0.86 };

  // #then its opacity is named
  assert.match(tabBarProblems(fit, 34).join(), /86% opaque/);
});

test("a last line that ends behind the bar is reported with its text", () => {
  // #given a page whose last line ends 17 px under the bar's top
  const fit = { ...FITS, last: { bottom: 760, text: "No payments yet" } };

  // #then the line and the bar are named
  assert.match(tabBarProblems(fit, 34).join(), /\("No payments yet"\) ends at 760 px, behind the tab bar that starts at 743 px/);
});

test("a page with nothing in it but the bar has no last line to judge", () => {
  // #given an empty page
  const fit = { ...FITS, last: null };

  // #then nothing is reported
  assert.deepEqual(tabBarProblems(fit, 34), []);
});
