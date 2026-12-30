import assert from "node:assert/strict";
import { test } from "node:test";
import { networkOf } from "./network-line.ts";

test("the network line tells a slow chain from an API that can't be reached", () => {
  // #given a healthy chain, one behind, no answer yet, and a failed read
  const lines = [networkOf({ stellar: { healthy: true } }, false), networkOf({ stellar: { healthy: false } }, false), networkOf(undefined, false), networkOf(undefined, true)];
  // #then each has its own words
  assert.deepEqual(lines.map(({ label }) => label), ["Live", "Catching up", "Checking", "Can't reach Veltrin"]);
});

test("a failed read keeps the last answer on screen", () => {
  // #given an earlier answer and a read that just failed
  // #then the line stays live
  assert.equal(networkOf({ stellar: { healthy: true } }, true).tone, "live");
});
