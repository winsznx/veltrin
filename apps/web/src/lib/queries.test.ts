import assert from "node:assert/strict";
import { test } from "node:test";
import { isSettled } from "./queries.ts";

test("a transfer still moving is read again, and one that ended isn't", () => {
  // #then only an end state settles it
  assert.deepEqual([isSettled({ state: "ATTESTATION_PENDING" }), isSettled({ state: "RECONCILED" })], [false, true]);
});
