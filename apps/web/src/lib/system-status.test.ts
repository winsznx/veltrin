import assert from "node:assert/strict";
import { test } from "node:test";
import { feeDetail, verdict, workerDetail, workerState } from "./system-status.ts";

/** Everything the API checks is healthy, and the API itself moved a transfer a moment ago. */
const at = (checkedInSecondsAgo: number | null) => ({
  ready: true,
  database: { healthy: true },
  stellar: { healthy: true },
  worker: { lastStepAt: "2026-12-30T12:00:00Z", checkedInSecondsAgo },
});

test("everything works only while the worker keeps checking in", () => {
  // #given a worker that checked in a minute ago, and one that did a second before that
  // #when each verdict is read
  // #then the second isn't everything working, though the API is healthy
  assert.deepEqual([verdict(at(60)).ok, verdict(at(61)).ok], [true, false]);
});

test("a recent transfer step doesn't pass for a running worker", () => {
  // #given a transfer that just moved and a worker silent for ten minutes
  // #when the worker's state is read
  // #then it has stopped, since the API moves transfers too
  assert.equal(workerState(at(600).worker), "stopped");
});

test("a worker that never checked in is unknown, not down", () => {
  // #given a worker from before check-ins
  // #when the verdict is read
  // #then it says what isn't known rather than calling it stopped
  assert.equal(verdict(at(null)).text, "The API is working. The settlement worker hasn't said it's running.");
});

test("the footer doesn't claim every system answers while the worker's state is unknown", () => {
  // #given a worker from before check-ins
  // #when the footer's verdict is read
  // #then it says the worker is unknown
  assert.equal(verdict(at(null)).short, "API working, worker unknown");
});

test("the worker's check-in and its last step are told apart", () => {
  // #given a worker that checked in now and last moved a transfer an hour ago, then one that never did either
  const now = Date.parse("2026-12-30T13:00:00Z");
  const never = { lastStepAt: null, checkedInSecondsAgo: null };
  // #then each says both facts
  assert.deepEqual(
    [workerDetail(at(5).worker, now), workerDetail(never, now)],
    ["Checked in just now. The last step on any transfer was 1 h ago", "Hasn't checked in. No transfer has moved yet"],
  );
});

test("a fee balance that couldn't be read isn't shown as zero", () => {
  // #given an account whose balance is missing
  const feePayer = { account: "G", balanceXlm: null, lastDay: { transactions: 1, feesXlm: "0.0125" }, starter: { perAccountXlm: "0", perDayXlm: "0", floorXlm: "0", lastDay: { accounts: 0, xlm: "0" } } };
  // #then it says so
  assert.equal(feeDetail(feePayer), "Veltrin's fee account paid 0.0125 XLM for 1 transaction in the last day. Its balance couldn't be read");
});
