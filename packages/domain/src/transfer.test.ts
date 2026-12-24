import assert from "node:assert/strict";
import { test } from "node:test";
import { FEE_HEADROOM, feeForBps, invoiceBurn } from "./finality.ts";
import { STATES, SETTLED, canMove, fundsState } from "./transfer.ts";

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
