import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./api.ts";
import { retryRead } from "./retry.ts";

test("a dropped connection or a server fault is read twice more, and a refusal never", () => {
  // #given no answer, a 500 and a 404 on their first failure, then no answer for the third time
  const offline = new ApiError(0, "offline");
  // #then only the first two are read again
  assert.deepEqual([retryRead(0, offline), retryRead(1, new ApiError(500, "")), retryRead(0, new ApiError(404, "")), retryRead(2, offline)], [true, true, false, false]);
});
