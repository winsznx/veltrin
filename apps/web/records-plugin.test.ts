import assert from "node:assert/strict";
import { test } from "node:test";
import { recordFile } from "./records-plugin.ts";

test("a record's path names its file in evidence/", () => {
  // #given the link a docs page gives a record
  // #when it's looked up, #then it's the file in the repository
  assert.match(recordFile("/records/gate-zero/G0.2.json") ?? "", /\/evidence\/gate-zero\/G0\.2\.json$/);
});

test("a path that climbs out of evidence/ names nothing", () => {
  // #given an encoded path to a file beside the folder
  // #when it's looked up, #then it's refused
  assert.equal(recordFile("/records/..%2Fpackage.json"), null);
});
