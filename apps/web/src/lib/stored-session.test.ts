import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { load, save } from "./stored-session.ts";

afterEach(() => {
  mock.restoreAll();
  Reflect.deleteProperty(globalThis, "localStorage");
});

function storage(over: Partial<Storage> = {}): void {
  const held = new Map<string, string>();
  const store = { getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key), ...over };
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
}

test("a saved session comes back, and signing out clears it", () => {
  // #given someone watching the demo
  storage();
  save({ kind: "demo" });
  const saved = load();
  // #when they leave
  save(null);
  // #then nothing is left
  assert.deepEqual([saved, load()], [{ kind: "demo" }, null]);
});

test("a stored session that isn't JSON reads as signed out", () => {
  // #given a damaged entry
  storage({ getItem: () => "{" });
  // #then nobody is signed in
  assert.equal(load(), null);
});

test("a browser that blocks storage doesn't stop anyone signing in", () => {
  // #given storage that refuses writes
  const warned = mock.method(console, "warn", () => undefined);
  storage({ setItem: () => { throw new Error("blocked"); } });
  // #when a session is saved
  save({ kind: "demo" });
  // #then it's only logged
  assert.equal(warned.mock.callCount(), 1);
});
