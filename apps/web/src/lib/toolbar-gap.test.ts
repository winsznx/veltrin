import assert from "node:assert/strict";
import { test } from "node:test";
import { settledGap, takesTyping, toolbarGap, type ViewportReading } from "./toolbar-gap.ts";

const onScreen = (layoutBottom: number, visualHeight = layoutBottom): ViewportReading => ({ layoutBottom, visualTop: 0, visualHeight, scale: 1, typing: false });

test("nothing lifts where a fixed bottom edge is already on screen: desktop, Chrome on a phone and each Safari layout measured", () => {
  // #given a 1440 by 900 desktop, Chrome at 390 by 844, and iOS 26.5 Safari's compact, bottom and top layouts
  const readings = [onScreen(900), onScreen(844), onScreen(714), onScreen(654), onScreen(660)];

  // #then none lifts
  assert.deepEqual(readings.map(toolbarGap), [0, 0, 0, 0, 0]);
});

test("Safari's toolbar over a stale layout viewport lifts the bar by what it covers", () => {
  // #given the layout viewport left at its 754 px height while the expanded toolbar leaves 654 px on screen
  // #then the bar lifts the 100 px the toolbar covers
  assert.equal(toolbarGap(onScreen(754, 654)), 100);
});

test("the visual viewport's offset counts toward what's on screen", () => {
  // #given a visual viewport moved 20 px down the layout viewport
  const reading = { ...onScreen(754, 654), visualTop: 20 };

  // #then only the 80 px below it is covered
  assert.equal(toolbarGap(reading), 80);
});

test("a field with focus never lifts the bar over the on-screen keyboard", () => {
  // #given the keyboard covering the bottom 336 px while a field has focus
  const reading = { ...onScreen(844, 508), typing: true };

  // #then the bar stays where it is
  assert.equal(toolbarGap(reading), 0);
});

test("pinch zoom never lifts the bar", () => {
  // #given a page zoomed to twice its size, so the visual viewport is half the layout viewport
  const reading = { ...onScreen(844, 422), scale: 2 };

  // #then the bar stays where it is
  assert.equal(toolbarGap(reading), 0);
});

test("less than a pixel between the edges is rounding, not a toolbar", () => {
  // #given a fixed bottom edge 0.6 px below the visual viewport's
  // #then nothing lifts
  assert.equal(toolbarGap(onScreen(714.6, 714)), 0);
});

test("a gap with a fraction of a pixel rounds up so the bar clears it", () => {
  // #given 100.5 px covered
  // #then the bar lifts 101 px
  assert.equal(toolbarGap(onScreen(754, 653.5)), 101);
});

test("only a focused field that brings up the keyboard counts as typing", () => {
  // #given text, email and number inputs, a textarea, a select, an editable block, then a checkbox, a submit input, a button and nothing
  const elements = [
    { tagName: "INPUT", type: "text" },
    { tagName: "INPUT", type: "email" },
    { tagName: "INPUT", type: "number" },
    { tagName: "TEXTAREA" },
    { tagName: "SELECT" },
    { tagName: "DIV", isContentEditable: true },
    { tagName: "INPUT", type: "checkbox" },
    { tagName: "INPUT", type: "submit" },
    { tagName: "BUTTON", type: "submit" },
    null,
  ];

  // #then the first six take typing and the rest don't
  assert.deepEqual(elements.map(takesTyping), [true, true, true, true, true, true, false, false, false, false]);
});

test("a lift waits while the viewport moves, as Chrome's address bar sliding back in reads 37 px on its way", () => {
  // #given 37 px measured mid-slide with nothing lifted yet
  // #then the bar stays on the bottom edge
  assert.equal(settledGap(37, 0, false), 0);
});

test("a lift lands once the viewport holds still, as Safari's stale layout viewport does", () => {
  // #given 100 px measured on a still viewport with nothing lifted yet
  // #then the bar lifts 100 px
  assert.equal(settledGap(100, 0, true), 100);
});

test("a smaller lift applies at once, even while the viewport moves", () => {
  // #given the bar lifted 100 px and the next scroll putting the layout viewport back on screen
  // #then the bar drops straight to the edge
  assert.equal(settledGap(0, 100, false), 0);
});
