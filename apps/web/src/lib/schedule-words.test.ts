import assert from "node:assert/strict";
import { test } from "node:test";
import { runLabel } from "./schedule-words.ts";

test("an open run the owner signs is ready to sign", () => {
  // #given a schedule whose runs the owner signs
  // #when its open run is labelled
  // #then the label asks for the signature
  assert.equal(runLabel("ready", "owner"), "Ready to sign");
});

test("an open run the scheduler key pays never asks the owner to sign", () => {
  // #given a passkey vault's schedule, which Veltrin's scheduler key pays
  // #when its open run is labelled
  // #then the label says it's due and asks for nothing
  assert.equal(runLabel("ready", "veltrin_scheduler"), "Due now");
});
