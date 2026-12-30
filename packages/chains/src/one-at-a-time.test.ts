import assert from "node:assert/strict";
import { test } from "node:test";
import { oneAtATime } from "./one-at-a-time.ts";

/** A promise that settles only when the test says so. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

test("a task waits for the one before it to finish", async () => {
  // #given a slow task already running
  const inTurn = oneAtATime();
  const order: string[] = [];
  const first = gate();
  const slow = inTurn(async () => {
    order.push("first started");
    await first.opened;
    order.push("first finished");
  });
  // #when a second task arrives meanwhile
  const next = inTurn(async () => void order.push("second started"));
  first.open();
  await Promise.all([slow, next]);
  // #then it starts only after the first has finished
  assert.deepEqual(order, ["first started", "first finished", "second started"]);
});

test("a task that fails still lets the next one run, and its caller sees the failure", async () => {
  // #given a task that fails
  const inTurn = oneAtATime();
  const failed = inTurn(async () => {
    throw new Error("user operation reverted");
  });
  // #when another task follows it
  const next = inTurn(async () => "minted");
  // #then the failure reaches its own caller and the next task still runs
  assert.deepEqual(
    await Promise.allSettled([failed, next]).then((results) => results.map(({ status }) => status)),
    ["rejected", "fulfilled"],
  );
});
