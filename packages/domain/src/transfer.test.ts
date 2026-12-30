import assert from "node:assert/strict";
import { test } from "node:test";
import { FEE_HEADROOM, feeForBps, invoiceBurn } from "./finality.ts";
import { SPLIT_BLOCKED, STATES, SETTLED, canMove, fundsState, splitWarning, type SplitRecord } from "./transfer.ts";

const AFTER_BURN = STATES.filter((state) => fundsState(state) === "in_transit" || fundsState(state) === "delivered");

test("a confirmed burn can never become rejected or unconfirmed", () => {
  for (const from of AFTER_BURN) {
    for (const to of ["SOURCE_SUBMITTING", "SOURCE_UNKNOWN", "SOURCE_REJECTED"] as const) {
      assert.equal(canMove(from, to), false, `${from} -> ${to}`);
    }
  }
});

test("a delivered transfer never goes back to being minted", () => {
  for (const from of ["DELIVERY_CONFIRMED", "ALLOCATING", "RECONCILED"] as const) {
    for (const to of ["ATTESTED", "DESTINATION_SUBMITTING"] as const) assert.equal(canMove(from, to), false);
  }
});

test("every state can reach an end", () => {
  const reachesEnd = new Set(SETTLED);
  for (let pass = 0; pass < STATES.length; pass++) {
    for (const from of STATES) if (STATES.some((to) => canMove(from, to) && reachesEnd.has(to))) reachesEnd.add(from);
  }
  assert.deepEqual([...reachesEnd].sort(), [...STATES].sort());
});

test("fees round up, including fractional basis points", () => {
  assert.equal(feeForBps(1_000_000n, 1.3), 130n);
  assert.equal(feeForBps(1n, 1.3), 1n);
  assert.equal(feeForBps(1_000_000n, 0), 0n);
});

test("an invoice burn still delivers the full amount when the fee doubles before the burn", () => {
  // #given
  const amount = 5_000_000n;
  const quoted = 1.3;
  // #when
  const { burn, maxFee } = invoiceBurn(amount, quoted);
  const charged = feeForBps(burn, quoted * Number(FEE_HEADROOM));
  // #then
  assert.ok(charged <= maxFee && burn - charged >= amount);
});

test("an invoice burn adds nothing when the route is free", () => {
  assert.deepEqual(invoiceBurn(5_000_000n, 0), { burn: 5_000_000n, maxFee: 0n });
});

test("a payment whose delivery was proven reads as delivered even if it later stops for a person", () => {
  assert.equal(fundsState("ACTION_REQUIRED", 500_000n), "delivered");
});

test("a payment that stopped before its delivery was proven needs a look", () => {
  assert.equal(fundsState("ACTION_REQUIRED"), "needs_attention");
});

const waitingForSplit = (changes: Partial<SplitRecord>): SplitRecord => ({ state: "DELIVERY_CONFIRMED", invoice: new Uint8Array(32), delivered: 500_000n, problem: SPLIT_BLOCKED.paused, failures: 1, ...changes });

test("a paused rule warns at once, saying the money is safe and that resuming the rule fixes it", () => {
  assert.equal(
    splitWarning(waitingForSplit({})),
    "The payment arrived and counts, and the USDC is safe at the invoice's address. It isn't split yet because the vault's income rule is paused. Once the owner resumes it, the worker splits it within a few minutes.",
  );
});

test("a vault with no rule warns that setting one fixes it", () => {
  assert.match(splitWarning(waitingForSplit({ problem: SPLIT_BLOCKED.unset })) ?? "", /no income rule\. Once the owner sets one/);
});

test("a split that failed once for another reason isn't worth a warning yet", () => {
  assert.equal(splitWarning(waitingForSplit({ problem: "rpc down", failures: 1 })), null);
});

test("a split that keeps failing for another reason warns without naming the rule", () => {
  assert.match(splitWarning(waitingForSplit({ problem: "HostError", failures: 4 })) ?? "", /failed 4 times so far, and the worker keeps trying/);
});

test("a payout has no split to warn about", () => {
  assert.equal(splitWarning(waitingForSplit({ invoice: null, failures: 9 })), null);
});
