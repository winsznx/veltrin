import assert from "node:assert/strict";
import { test } from "node:test";
import { remembered } from "./remembered.ts";

const TERMS = { freshMs: 60_000, keepMs: 600_000, pauseMs: () => 5_000 };

/** A source that counts what it's asked, on a clock the test moves. */
function source() {
  const state = { asked: 0, down: false, now: 0 };
  const ask = remembered(
    async (key: string) => {
      state.asked += 1;
      if (state.down) throw new Error("down");
      return `${key}:${state.asked}`;
    },
    TERMS,
    () => state.now,
  );
  return { state, ask };
}

test("callers at the same moment share one request", async () => {
  // #given a source nobody has asked yet
  const { state, ask } = source();

  // #when sixty callers ask it at once
  await Promise.all(Array.from({ length: 60 }, () => ask("6/27")));

  // #then it was asked once
  assert.equal(state.asked, 1);
});

test("a recent answer is served again, and an older one is asked for again", async () => {
  // #given an answer
  const { state, ask } = source();
  await ask("6/27");

  // #when it is asked for within the fresh time, then after it
  state.now = 59_999;
  const again = await ask("6/27");
  state.now = 60_000;
  const later = await ask("6/27");

  // #then only the second reached the source
  assert.deepEqual([again, later], ["6/27:1", "6/27:2"]);
});

test("each key has its own answer", async () => {
  // #given one source and two routes
  const { ask } = source();

  // #when each is asked for
  // #then neither gets the other's
  assert.deepEqual([await ask("6/27"), await ask("3/27")], ["6/27:1", "3/27:2"]);
});

test("a source that goes down is answered for by its last answer, until that is too old", async () => {
  // #given an answer, and a source that then fails
  const { state, ask } = source();
  await ask("6/27");
  state.down = true;

  // #when it's asked for just inside the bound
  state.now = 599_999;
  const kept = await ask("6/27");

  // #then the last answer stands in, and past the bound the failure shows
  assert.equal(kept, "6/27:1");
  state.now = 610_000;
  await assert.rejects(ask("6/27"), /down/);
});

test("a failing source is left alone between tries, even with nothing to serve", async () => {
  // #given a source that is down and has never answered
  const { state, ask } = source();
  state.down = true;
  await assert.rejects(ask("6/27"), /down/);

  // #when it's asked for again within the pause
  state.now = 4_999;
  await assert.rejects(ask("6/27"), /down/);

  // #then it wasn't asked a second time
  assert.equal(state.asked, 1);
});
