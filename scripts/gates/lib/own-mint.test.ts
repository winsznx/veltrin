import assert from "node:assert/strict";
import { test } from "node:test";
import type { Address } from "viem";
import { entryPoint08Address } from "viem/account-abstraction";
import { CIRCLE_FORWARD_HOOK } from "@veltrin/chains/cctp";
import { ownMintProblem, type DeliveredPayout } from "./own-mint.ts";

const RELAYER: Address = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";
const CIRCLE: Address = "0x000000000000000000000000000000000000c1c1";

/** A payout burned at noon that the worker began delivering `seconds` later. */
const timelineOf = (seconds: number) => [
  { state: "SOURCE_SUBMITTING", at: "2026-12-30T12:00:00.000Z" },
  { state: "ATTESTED", at: "2026-12-30T12:00:05.000Z" },
  { state: "DESTINATION_SUBMITTING", at: new Date(Date.parse("2026-12-30T12:00:00.000Z") + seconds * 1000).toISOString() },
  { state: "DELIVERY_CONFIRMED", at: "2026-12-30T12:05:00.000Z" },
];

/** A payout with forwarding off that the worker minted with its relayer's user operation. */
const mintedByWorker: DeliveredPayout = {
  hookData: "0x",
  mintTo: entryPoint08Address,
  userOperations: [{ sender: RELAYER, success: true }],
  timeline: timelineOf(8),
  madeOutsideApp: true,
};

test("a payout with forwarding off, minted by the relayer's user operation, passes", () => {
  // #given the payout the gate expects
  // #when it is checked against the relayer
  // #then nothing is wrong with it
  assert.equal(ownMintProblem(mintedByWorker, RELAYER), undefined);
});

test("a payout that asked Circle's forwarder fails, whoever minted it", () => {
  // #given the same mint, but the message carries Circle's forwarding hook
  const forwarded = { ...mintedByWorker, hookData: CIRCLE_FORWARD_HOOK };

  // #when it is checked
  // #then forwarding is the problem
  assert.equal(ownMintProblem(forwarded, RELAYER), "the payout asked Circle's forwarder to mint it");
});

test("a mint sent straight to the transmitter, not through the EntryPoint, fails", () => {
  // #given a plain transaction, the way a forwarder or anyone else would mint
  const plain = { ...mintedByWorker, mintTo: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275" as const, userOperations: [] };

  // #when it is checked
  // #then it isn't a user operation
  assert.equal(ownMintProblem(plain, RELAYER), "the mint didn't go through EntryPoint v0.8");
});

test("a user operation from someone other than the relayer fails", () => {
  // #given a mint through the EntryPoint from another account
  const stranger = { ...mintedByWorker, userOperations: [{ sender: CIRCLE, success: true }] };

  // #when it is checked
  // #then the relayer's operation is missing
  assert.equal(ownMintProblem(stranger, RELAYER), `the mint carries no user operation from the relayer ${RELAYER}`);
});

test("the relayer's user operation that reverted fails", () => {
  // #given the relayer's operation, reverted inside a mined bundle
  const reverted = { ...mintedByWorker, userOperations: [{ sender: RELAYER, success: false }] };

  // #when it is checked
  // #then the revert is the problem
  assert.equal(ownMintProblem(reverted, RELAYER), "the relayer's user operation reverted");
});

test("a receipt that never shows the worker delivering fails", () => {
  // #given a timeline that goes from attested to delivered
  const skipped = { ...mintedByWorker, timeline: timelineOf(8).filter(({ state }) => state !== "DESTINATION_SUBMITTING") };

  // #when it is checked
  // #then the worker's delivery is missing
  assert.equal(ownMintProblem(skipped, RELAYER), "the receipt never shows the worker delivering");
});

test("a payout the worker didn't find outside the app fails", () => {
  // #given a payout made through the app
  const inApp = { ...mintedByWorker, madeOutsideApp: false };

  // #when it is checked
  // #then it doesn't count as the worker following it
  assert.equal(ownMintProblem(inApp, RELAYER), "the worker didn't find the payout itself, outside the app");
});

/** The same mint for a payout that asked Circle's forwarder, which didn't deliver it. */
const mintedLate: DeliveredPayout = { ...mintedByWorker, hookData: CIRCLE_FORWARD_HOOK, timeline: timelineOf(121) };

test("a payout the forwarder left alone for two minutes, then minted by the worker, passes as a late run", () => {
  assert.equal(ownMintProblem(mintedLate, RELAYER, "late"), undefined);
});

test("a late run whose worker didn't wait for the forwarder fails", () => {
  // #given the worker's mint a minute after the burn
  const early = { ...mintedLate, timeline: timelineOf(60) };

  // #then it doesn't show the two-minute wait
  assert.equal(ownMintProblem(early, RELAYER, "late"), "the worker delivered after 60000 ms, before the forwarder's two minutes were up");
});

test("a late run the forwarder delivered after all fails", () => {
  // #given a mint sent by Circle, with no user operation from the relayer
  const byCircle = { ...mintedLate, mintTo: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275" as const, userOperations: [], timeline: timelineOf(121).filter(({ state }) => state !== "DESTINATION_SUBMITTING") };

  // #then nothing is recorded as the worker's
  assert.equal(ownMintProblem(byCircle, RELAYER, "late"), "the receipt never shows the worker delivering");
});

test("a late run needs a payout that asked the forwarder", () => {
  assert.equal(ownMintProblem({ ...mintedLate, hookData: "0x" }, RELAYER, "late"), "the payout never asked Circle's forwarder, so there was nothing to wait for");
});
