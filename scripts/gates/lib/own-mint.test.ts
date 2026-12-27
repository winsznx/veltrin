import assert from "node:assert/strict";
import { test } from "node:test";
import type { Address } from "viem";
import { entryPoint08Address } from "viem/account-abstraction";
import { CIRCLE_FORWARD_HOOK } from "@veltrin/chains/cctp";
import { ownMintProblem, type DeliveredPayout } from "./own-mint.ts";

const RELAYER: Address = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";
const CIRCLE: Address = "0x000000000000000000000000000000000000c1c1";

/** A payout with forwarding off that the worker minted with its relayer's user operation. */
const mintedByWorker: DeliveredPayout = {
  hookData: "0x",
  mintTo: entryPoint08Address,
  userOperations: [{ sender: RELAYER, success: true }],
  timeline: [{ state: "ATTESTED" }, { state: "DESTINATION_SUBMITTING" }, { state: "DELIVERY_CONFIRMED" }],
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
  const skipped = { ...mintedByWorker, timeline: [{ state: "ATTESTED" }, { state: "DELIVERY_CONFIRMED" }] };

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
