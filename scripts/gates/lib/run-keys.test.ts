import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import { keepRunKeys, leftoverRuns, RUN_KEYS_DIR } from "./run-keys.ts";

const OWNER = "GCSIPDYQEEZ5FH6O4LZQ3IALHIWWBYLG2JAMAMNZJNCWE4KUWY55M7TT";
const HELD = { wallet: "CA65JH73XZU5BSHAGPZ7JWQXVWJMNNKQAO3AZR7JIJMYAVZ65WIYLX2H", vault: "CDLQQ3HM4IIXXCDBZRGT7ULPTNQAYL2UXRTKY7A3V4JZSGNDCXKS3DJR", signer: "accountOwner", rule: 0 };
const freshDir = (): string => `${mkdtempSync(join(tmpdir(), "gate-keys-"))}/`;

test("the run's keys are on disk, readable by their owner only, before the run holds anything", () => {
  // #given
  const dir = freshDir();
  const feeKey = Keypair.random();
  const accountOwner = Keypair.random();
  // #when
  const keys = keepRunKeys("scripts/gates/vault-policy-repay.ts", OWNER, feeKey, { accountOwner }, dir);
  // #then
  const [left] = leftoverRuns(dir);
  assert.deepEqual(
    [statSync(keys.path).mode & 0o777, left?.run.feeKey, left?.run.signers.accountOwner, left?.run.held],
    [0o600, feeKey.secret(), accountOwner.secret(), undefined],
  );
});

test("what the run holds is added to its file as soon as it exists", () => {
  // #given
  const dir = freshDir();
  const keys = keepRunKeys("scripts/gates/vault-policy.ts", OWNER, Keypair.random(), {}, dir);
  // #when
  keys.holds(HELD);
  // #then
  assert.deepEqual(leftoverRuns(dir)[0]?.run.held, HELD);
});

test("a key the run made part way is kept beside what it can empty", () => {
  // #given
  const dir = freshDir();
  const keys = keepRunKeys("scripts/gates/passkey-starter.ts", OWNER, Keypair.random(), {}, dir);
  const recoveryKey = Keypair.random();
  // #when
  keys.holds({ ...HELD, signer: "recoveryKey", escalate: true }, recoveryKey);
  // #then
  assert.equal(leftoverRuns(dir)[0]?.run.signers.recoveryKey, recoveryKey.secret());
});

test("a released run leaves nothing to sweep", () => {
  // #given
  const dir = freshDir();
  const keys = keepRunKeys("scripts/gates/vault-policy.ts", OWNER, Keypair.random(), {}, dir);
  // #when
  keys.release();
  // #then
  assert.deepEqual(leftoverRuns(dir), []);
});

test("no folder means no leftover runs", () => {
  // #given
  const dir = `${freshDir()}missing/`;
  // #when
  const runs = leftoverRuns(dir);
  // #then
  assert.deepEqual(runs, []);
});

test("the keys live under internal/, which git ignores", () => {
  // #given
  const segments = RUN_KEYS_DIR.split("/").filter(Boolean);
  // #when
  const parent = segments.at(-2);
  // #then
  assert.deepEqual([parent, segments.at(-1)], ["internal", "gate-keys"]);
});
