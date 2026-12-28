import assert from "node:assert/strict";
import { test } from "node:test";
import { isConnectionLost, isRequestTimeout, whileAccountMissing, whilePreflightBusy } from "./util.ts";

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

const missing = new Error("Account not found: GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT");

test("an account the RPC briefly fails to find is looked up again until it answers", async () => {
  // #given
  let calls = 0;
  const attempt = async () => (++calls < 3 ? Promise.reject(missing) : "account");
  // #when
  const result = await whileAccountMissing(attempt, [1, 1, 1], noPause);
  // #then
  assert.deepEqual([result, calls], ["account", 3]);
});

test("an account lookup that fails some other way is thrown at once", async () => {
  // #given
  let calls = 0;
  const attempt = async () => (calls++, Promise.reject(new Error("unexpected ledger entry type for account: trustline")));
  // #when
  const result = whileAccountMissing(attempt, [1, 1, 1], noPause);
  // #then
  await assert.rejects(result, /unexpected ledger entry/);
  assert.equal(calls, 1);
});

test("an account that stays missing fails after the last wait", async () => {
  // #given
  let calls = 0;
  const attempt = async () => (calls++, Promise.reject(missing));
  // #when
  const result = whileAccountMissing(attempt, [1, 1], noPause);
  // #then
  await assert.rejects(result, (error) => error === missing);
  assert.equal(calls, 3);
});

test("a request the HTTP client gave up on reads as a timeout", () => {
  // #given
  const timedOut = Object.assign(new Error("timeout of 15000 ms exceeded"), { code: "ECONNABORTED" });
  // #when
  const read = isRequestTimeout(timedOut);
  // #then
  assert.equal(read, true);
});

test("an RPC error isn't mistaken for a timeout", () => {
  // #given
  const refused = busy;
  // #when
  const read = isRequestTimeout(refused);
  // #then
  assert.equal(read, false);
});

test("a connection that dropped before the RPC answered reads as lost", () => {
  // #given the error Node's fetch gives when the connection drops
  const dropped = Object.assign(new Error("fetch failed"), { isAxiosError: true, response: undefined });
  // #when
  const read = isConnectionLost(dropped);
  // #then
  assert.equal(read, true);
});

test("an RPC that answered with an error isn't read as a lost connection", () => {
  // #given
  const answered = new Error("transaction simulation failed");
  // #when
  const read = isConnectionLost(answered);
  // #then
  assert.equal(read, false);
});
