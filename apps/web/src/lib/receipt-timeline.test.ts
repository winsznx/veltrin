import assert from "node:assert/strict";
import { test } from "node:test";
import type { Receipt } from "./api.ts";
import { entriesBeforeFollowing } from "./receipt-timeline.ts";

const timeline: Receipt["timeline"] = [
  { state: "SOURCE_SUBMITTING", at: "2026-12-25T01:53:19.000Z" },
  { state: "ATTESTATION_PENDING", at: "2026-12-25T11:03:57.000Z" },
  { state: "ATTESTED", at: "2026-12-25T11:03:57.500Z" },
  { state: "DELIVERY_CONFIRMED", at: "2026-12-25T11:03:58.000Z" },
];

test("a payout the worker found hours after its burn marks the gap after the burn", () => {
  // #given a burn at 01:53 that the worker took up at 11:03
  // #when the receipt's timeline is laid out
  const before = entriesBeforeFollowing({ followedAt: "2026-12-25T11:03:55.000Z", timeline });
  // #then the worker's line goes after the burn and before the first step it took
  assert.equal(before, 1);
});

test("a payout the worker found within a minute shows no extra line", () => {
  // #given a burn the worker took up 11 seconds later
  // #when the receipt's timeline is laid out
  const before = entriesBeforeFollowing({ followedAt: "2026-12-25T01:53:30.000Z", timeline });
  // #then there is no gap to explain
  assert.equal(before, null);
});

test("a payout the app made shows no extra line", () => {
  // #given a transfer the app registered before sending it
  // #when the receipt's timeline is laid out
  const before = entriesBeforeFollowing({ followedAt: null, timeline });
  // #then nothing marks when it was followed
  assert.equal(before, null);
});

test("a late payout not yet stepped puts the worker's line last", () => {
  // #given a burn the worker took up hours later and hasn't stepped yet
  // #when the receipt's timeline is laid out
  const before = entriesBeforeFollowing({ followedAt: "2026-12-25T11:03:55.000Z", timeline: timeline.slice(0, 1) });
  // #then the line follows the burn, the only entry
  assert.equal(before, 1);
});
