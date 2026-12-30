import assert from "node:assert/strict";
import { test } from "node:test";
import { findChrome, type Machine } from "./chrome.ts";

const machine = (platform: NodeJS.Platform, installed: string[], env: Record<string, string> = {}): Machine => ({ platform, env, home: "/home/ada", exists: (path) => installed.includes(path) });

test("Chrome is found on Linux through the PATH", () => {
  // #given Linux with Chrome in a directory on the PATH
  const linux = machine("linux", ["/opt/tools/google-chrome"], { PATH: "/usr/bin:/opt/tools" });
  // #when it's looked for, #then that one is used
  assert.equal(findChrome(linux), "/opt/tools/google-chrome");
});

test("Chrome is found where Windows installs it", () => {
  // #given Windows with Chrome under Program Files
  const windows = machine("win32", ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"], { PROGRAMFILES: "C:\\Program Files" });
  // #when it's looked for, #then that one is used
  assert.equal(findChrome(windows), "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe");
});

test("CHROME_PATH wins over an installed Chrome", () => {
  // #given a Mac with Chrome installed and CHROME_PATH naming another build
  const mac = machine("darwin", ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/tmp/chrome"], { CHROME_PATH: "/tmp/chrome" });
  // #when it's looked for, #then the named one is used
  assert.equal(findChrome(mac), "/tmp/chrome");
});

test("a CHROME_PATH with nothing at it is refused, not ignored", () => {
  // #given CHROME_PATH naming a file that isn't there
  const linux = machine("linux", ["/usr/bin/chromium"], { CHROME_PATH: "/nope" });
  // #when it's looked for, #then it stops and names the path
  assert.throws(() => findChrome(linux), /CHROME_PATH is \/nope/);
});

test("a machine without Chrome gets null, so the build can go on", () => {
  // #given Linux with no browser
  // #when it's looked for, #then there's none
  assert.equal(findChrome(machine("linux", [], { PATH: "/usr/bin" })), null);
});
