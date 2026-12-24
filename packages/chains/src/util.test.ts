import assert from "node:assert/strict";
import { test } from "node:test";
import { whilePreflightBusy } from "./util.ts";

const busy = { code: -32004, message: "preflight queue full; retry later" };
const noPause = async () => {};

test("a full preflight queue is tried again until the RPC answers", async () => {
  // #given
  let calls = 0;
  const attempt = async () => (++calls < 3 ? Promise.reject(busy) : "simulated");
  // #when
  const result = await whilePreflightBusy(attempt, [1, 1, 1], noPause);
  // #then
  assert.deepEqual([result, calls], ["simulated", 3]);
});

test("any other failure is thrown at once", async () => {
  let calls = 0;
  const attempt = async () => (calls++, Promise.reject(new Error("contract trapped")));
  await assert.rejects(whilePreflightBusy(attempt, [1, 1, 1], noPause), /trapped/);
  assert.equal(calls, 1);
});

test("a queue that stays full fails after the last wait", async () => {
  let calls = 0;
  const attempt = async () => (calls++, Promise.reject(busy));
  await assert.rejects(whilePreflightBusy(attempt, [1, 1], noPause), (error) => error === busy);
  assert.equal(calls, 3);
});
