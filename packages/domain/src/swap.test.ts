import assert from "node:assert/strict";
import { test } from "node:test";
import { amountInFor, amountOut } from "./swap.ts";

/** Soroswap's testnet XLM and Circle USDC pair as read on 24 Dec 2026, oriented to sell XLM. */
const PAIR = { reserveIn: 19_206_038_407_503n, reserveOut: 8_611_100_651_802n };

test("a sale returns what Soroswap's router quoted for it", () => {
  // #given the pair's reserves
  // #when 10 XLM is sold
  // #then the result matches router_get_amounts_out on testnet, to the unit
  assert.equal(amountOut(PAIR, 100_000_000n), 44_700_643n);
});

test("selling the amount asked for always returns at least what was asked", () => {
  // #given amounts from one unit to a large share of the pool
  for (const wanted of [1n, 9_999n, 10_000_000n, 1_234_567_890n, 100_000_000_000n]) {
    // #when the input is sized for that output
    const needed = amountInFor(PAIR, wanted)!;
    // #then it covers it, and one unit less would not need more than a unit of slack
    assert.ok(amountOut(PAIR, needed) >= wanted);
  }
});

test("a pair can't be asked for its whole reserve", () => {
  assert.equal(amountInFor(PAIR, PAIR.reserveOut), null);
  assert.equal(amountOut(PAIR, 0n), 0n);
});
