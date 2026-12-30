import assert from "node:assert/strict";
import { test } from "node:test";
import type { Transfer } from "@veltrin/store/transfers";
import { formatUsdc, receiptFor } from "./receipt.ts";

const AT = new Date("2026-12-20T12:00:00Z");

const payout = (changes: Partial<Transfer>): Transfer => ({
  id: "t",
  direction: "out",
  speed: "standard",
  sourceDomain: 27,
  destinationDomain: 6,
  sourceTx: "burn",
  sourceValidUntil: AT,
  vault: "vault",
  recipient: "payee",
  invoice: null,
  amount: 1_000_000n,
  state: "DESTINATION_SUBMITTING",
  nonce: null,
  message: null,
  attestation: null,
  destinationTx: "mint",
  delivered: null,
  deliveredPosition: null,
  allocationTx: null,
  allocation: null,
  problem: null,
  failures: 0,
  stateSince: AT,
  createdAt: AT,
  madeOutsideApp: false,
  followedAt: null,
  ...changes,
});

test("a mint that was sent but not proven is not shown as delivered", () => {
  const receipt = receiptFor(payout({}), []);
  assert.equal(receipt.funds, "in_transit");
  assert.equal(receipt.transactions.mint, null);
  assert.equal(receipt.delivered, null);
});

test("a finished payout shows what arrived, the fee and both transactions", () => {
  const receipt = receiptFor(payout({ state: "RECONCILED", delivered: 947_334n }), []);
  assert.deepEqual([receipt.sent, receipt.delivered, receipt.fee], ["1.000000", "0.947334", "0.052666"]);
  assert.equal(receipt.transactions.burn.url, "https://stellar.expert/explorer/testnet/tx/burn");
  assert.equal(receipt.transactions.mint?.url, "https://sepolia.basescan.org/tx/mint");
});

test("amounts stay exact at any size", () => {
  assert.equal(formatUsdc(1n), "0.000001");
  assert.equal(formatUsdc(9_007_199_254_740_993_000_001n), "9007199254740993.000001");
});

test("income from Polygon reads as a standard transfer even if its burn asked for a fast one", () => {
  // #given a payment recorded before payments from Polygon asked for the standard speed
  const receipt = receiptFor(payout({ direction: "in", speed: "fast", sourceDomain: 7, destinationDomain: 27 }), []);

  // #then the receipt says how Circle moved it
  assert.equal(receipt.speed, "standard");
});
