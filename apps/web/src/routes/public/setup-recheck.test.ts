import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { ApiError } from "../../lib/api.ts";
import type { RecoveryKey } from "../../lib/recovery-key.ts";
import { landedKey, landedVault } from "./setup-recheck.ts";

afterEach(() => mock.restoreAll());

const TAKEN = new ApiError(409, "This account already has one");
const KEY = { account: "CD", secret: "not a real key" } as RecoveryKey;
const vaultAnswer = (deployed: boolean): void => {
  mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ vault: "CV", deployed })));
};

test("a vault that landed on the last try is taken up instead of failing the setup", async () => {
  // #given a refusal, and a chain that shows the vault
  vaultAnswer(true);
  // #then the setup carries on with it
  assert.equal(await landedVault("CD", TAKEN), "CV");
});

test("a vault that isn't on the chain hasn't landed, whatever the refusal says", async () => {
  // #given the same refusal, and no vault
  vaultAnswer(false);
  // #then the error stands
  assert.equal(await landedVault("CD", TAKEN), null);
});

test("any other error isn't read as a vault that landed", async () => {
  // #given a relay at its cap, though the chain would show a vault
  vaultAnswer(true);
  // #then the error stands
  assert.equal(await landedVault("CD", new ApiError(429, "Try later")), null);
});

test("a recovery key is shown only once the chain says it signs for the account", async () => {
  // #given a try that may have landed, seen by a chain that has the key, one that doesn't, and one that can't be read
  const holds = [() => Promise.resolve(true), () => Promise.resolve(false), () => Promise.reject(new Error("offline"))];
  // #then only the first is the account's key
  assert.deepEqual(await Promise.all(holds.map((answer) => landedKey(KEY, TAKEN, answer))), [KEY, null, null]);
});

test("an account whose key came from somewhere else has none to show", async () => {
  // #given a refusal with no key sent from this page
  // #then there's nothing to show
  assert.equal(await landedKey(null, TAKEN, () => Promise.resolve(true)), null);
});
