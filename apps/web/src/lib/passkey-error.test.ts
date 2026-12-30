import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./api.ts";
import { explain, PasskeyError } from "./passkey-error.ts";

const named = (name: string, message = "x"): Error => Object.assign(new Error(message), { name });

for (const [what, error, message] of [
  ["a prompt the owner closed", named("NotAllowedError"), /closed the passkey prompt/],
  ["a device that already has one", named("InvalidStateError"), /already has a passkey/],
  ["another site", named("SecurityError"), /work on veltrin\.xyz only/],
  ["a browser without P-256 passkeys", named("NotSupportedError"), /Try Safari or Chrome/],
  ["a refusal from the API, in its own words", new ApiError(429, "The relay is at its cap"), /^The relay is at its cap$/],
  ["anything unknown", "boom", /^The passkey step stopped: boom$/],
] as const)
  test(`a passkey step that stops is worded for ${what}`, () => {
    // #when the error is read
    // #then the owner is told what happened
    assert.match(explain(error).message, message);
  });

test("an error already worded for the owner is left alone", () => {
  // #given one the passkey code raised itself
  const error = new PasskeyError("That recovery key no longer signs for this account.");
  // #then it's the same one
  assert.equal(explain(error), error);
});
