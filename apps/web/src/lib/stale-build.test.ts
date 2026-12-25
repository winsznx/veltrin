import assert from "node:assert/strict";
import { test } from "node:test";
import { staleBuildRecovery } from "./stale-build.ts";

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}

test("a page whose code is gone after a deploy is loaded fresh", () => {
  // #given a tab still running the previous build
  const opened: string[] = [];
  const recovery = staleBuildRecovery(memoryStorage(), (target) => opened.push(target));
  // #when the status page's chunk fails to load
  const reloading = recovery.failed("/status");
  // #then the status page itself is loaded fresh
  assert.deepEqual({ reloading, opened }, { reloading: true, opened: ["/status"] });
});

test("a page that still fails after its fresh load shows the error instead of reloading again", () => {
  // #given the status page was already loaded fresh once and never loaded cleanly
  const storage = memoryStorage();
  const opened: string[] = [];
  staleBuildRecovery(storage, () => undefined).failed("/status");
  const recovery = staleBuildRecovery(storage, (target) => opened.push(target));
  // #when its code fails to load again
  const reloading = recovery.failed("/status");
  // #then nothing reloads
  assert.deepEqual({ reloading, opened }, { reloading: false, opened: [] });
});

test("another page still gets its fresh load after one failed for good", () => {
  // #given the status page already used its fresh load
  const storage = memoryStorage();
  staleBuildRecovery(storage, () => undefined).failed("/status");
  const opened: string[] = [];
  const recovery = staleBuildRecovery(storage, (target) => opened.push(target));
  // #when the docs fail to load
  recovery.failed("/docs/fees");
  // #then the docs are loaded fresh
  assert.deepEqual(opened, ["/docs/fees"]);
});

test("a clean load lets the next deploy reload the same page again", () => {
  // #given the status page was loaded fresh and then loaded cleanly
  const storage = memoryStorage();
  staleBuildRecovery(storage, () => undefined).failed("/status");
  staleBuildRecovery(storage, () => undefined).loaded();
  const opened: string[] = [];
  const recovery = staleBuildRecovery(storage, (target) => opened.push(target));
  // #when a later deploy breaks it in the same tab
  recovery.failed("/status");
  // #then it is loaded fresh again
  assert.deepEqual(opened, ["/status"]);
});
