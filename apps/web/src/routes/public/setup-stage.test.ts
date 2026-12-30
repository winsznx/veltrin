import assert from "node:assert/strict";
import { test } from "node:test";
import { stateOf, type Stage } from "./setup-stage.ts";

test("while the recovery key is added, what came before is done and saving it waits", () => {
  // #given a setup at the recovery step
  const steps: Stage[] = ["account", "vault", "recovery", "save"];
  // #then each step stands where it should
  assert.deepEqual(steps.map((step) => stateOf(step, "recovery")), ["done", "done", "current", "waiting"]);
});

test("nothing is done before the setup starts", () => {
  // #then the first step waits
  assert.equal(stateOf("account", "idle"), "waiting");
});
