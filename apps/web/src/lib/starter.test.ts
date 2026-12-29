import assert from "node:assert/strict";
import { test } from "node:test";
import type { StarterStatus } from "./api.ts";
import { starterCopy } from "./starter.ts";

const status = (change: Partial<StarterStatus>): StarterStatus => ({ amount: "20", sent: null, blocked: null, ...change });
const sent = (landed: boolean): StarterStatus["sent"] => ({ tx: "ab".repeat(32), bookedAt: "2026-12-29T10:00:00.000Z", landed, ledger: landed ? 9 : null });

test("landed starter XLM is named with its amount", () => {
  // #given a transfer that landed
  // #when the fund page words it
  const copy = starterCopy(status({ sent: sent(true) }));
  // #then it says Veltrin sent 20 testnet XLM to start
  assert.equal(copy.title, "Veltrin sent your account 20 testnet XLM to start");
});

test("a transfer on its way says it's being sent", () => {
  // #given a transfer that hasn't landed yet
  // #when the fund page words it
  const copy = starterCopy(status({ sent: sent(false) }));
  // #then it is sending
  assert.equal(copy.tone, "sending");
});

test("an account that can still be sent XLM is offered the ask", () => {
  // #given nothing sent and nothing blocking
  // #when the fund page words it
  const copy = starterCopy(status({}));
  // #then the owner can ask from the page
  assert.equal(copy.canAsk, true);
});

test("past the day's cap the page says so and points at a wallet", () => {
  // #given the day's cap reached
  // #when the fund page words it
  const copy = starterCopy(status({ blocked: "day" }));
  // #then it says today's XLM is gone and how to fund the account instead
  assert.match(copy.body, /^Veltrin has sent all the testnet XLM it gives out today.*from any wallet/);
});

test("past the day's cap there is nothing to ask for", () => {
  // #given the day's cap reached
  // #when the fund page words it
  const copy = starterCopy(status({ blocked: "day" }));
  // #then no ask is offered
  assert.equal(copy.canAsk, false);
});

test("below the fee account's floor the page says Veltrin isn't sending", () => {
  // #given the floor reached
  // #when the fund page words it
  const copy = starterCopy(status({ blocked: "floor" }));
  // #then it says so plainly
  assert.match(copy.body, /^Veltrin isn't sending testnet XLM right now/);
});

test("an account not made on /start gets the wallet path alone", () => {
  // #given an account Veltrin's relay didn't deploy
  // #when the fund page words it
  const copy = starterCopy(status({ blocked: "account" }));
  // #then it isn't offered starter XLM
  assert.equal(copy.canAsk, false);
});

test("before the reading arrives the page still gives the wallet path", () => {
  // #given no reading yet
  // #when the fund page words it
  const copy = starterCopy(undefined);
  // #then it points at a wallet that can pay a contract address
  assert.match(copy.body, /from any wallet that can pay a contract address/);
});
