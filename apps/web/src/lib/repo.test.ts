import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceUrl, REPO_URL } from "./repo.ts";

test("until the build says the repository is public, records load from this site", () => {
  // #given a build with no VITE_REPO_PUBLIC
  // #then nothing links to GitHub
  assert.deepEqual([REPO_URL, evidenceUrl("rent/a.json")], [null, "/records/rent/a.json"]);
});
