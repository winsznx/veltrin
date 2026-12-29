import assert from "node:assert/strict";
import { test } from "node:test";
import { readVersion } from "./version.ts";

const COMMIT = "1e862fc3d0b5a4e9f8c7b6a5d4e3f2a1b0c9d8e7";
const TREE = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";

test("an archive's stamp gives the commit and tree it was made from", () => {
  // #given the file as git archive writes it
  // #then both hashes come back
  assert.deepEqual(readVersion(`${COMMIT} ${TREE}\n`), { commit: COMMIT, tree: TREE });
});

test("a checkout's placeholder gives no version rather than a wrong one", () => {
  // #given the file as it sits in the repository
  // #then neither hash is claimed
  assert.deepEqual(readVersion("$Format:%H %T$\n"), { commit: null, tree: null });
});
