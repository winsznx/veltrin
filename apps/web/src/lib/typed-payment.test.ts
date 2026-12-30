import assert from "node:assert/strict";
import { test } from "node:test";
import { rememberTyped, typedFor } from "./typed-payment.ts";

function memory() {
  const held = new Map<string, string>();
  return { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) };
}
const typed = { recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7", amount: "5", destination: "base-sepolia" };

test("what was typed comes back for the quote it became", () => {
  // #given a payment typed for one quote
  const store = memory();
  rememberTyped("quote-1", typed, store);

  // #then that quote has it
  assert.deepEqual(typedFor("quote-1", store), typed);
});

test("a quote made somewhere else has nothing typed for it", () => {
  // #given a payment typed for another quote
  const store = memory();
  rememberTyped("quote-1", typed, store);

  // #then this one has none
  assert.equal(typedFor("quote-2", store), null);
});
