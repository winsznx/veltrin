import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const file = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), "utf8");

test("LOBSTR's GPL package isn't installed for Stellar Wallets Kit to load", async () => {
  // #given the lockfile every install and build follows
  const lockfile = await file("../../../../pnpm-lock.yaml");
  // #when its packages are searched for LOBSTR's
  const installed = /@lobstrco\/signer-extension-api@\d/.test(lockfile);
  // #then none is there
  assert.equal(installed, false);
});

test("the wallet list doesn't come from the kit's own defaults, which load LOBSTR's module", async () => {
  // #given the file that loads the kit
  const source = await file("./wallet.ts");
  // #when it's searched for the kit's default list
  const usesDefaults = source.includes("stellar-wallets-kit/modules/utils");
  // #then it doesn't use it
  assert.equal(usesDefaults, false);
});
