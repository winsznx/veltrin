import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const file = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), "utf8");

for (const [wallet, name] of [["LOBSTR's GPL", "@lobstrco/signer-extension-api"], ["xBull's AGPL", "@creit.tech/xbull-wallet-connect"]] as const)
  test(`${wallet} package isn't installed for Stellar Wallets Kit to load`, async () => {
    // #given the lockfile every install and build follows
    const lockfile = await file("../../../../pnpm-lock.yaml");
    // #when its packages are searched for the wallet's
    const installed = new RegExp(`${name}@\\d`).test(lockfile);
    // #then none is there
    assert.equal(installed, false);
  });

test("the wallet list doesn't come from the kit's own defaults, which load both", async () => {
  // #given the file that loads the kit
  const source = await file("./wallet.ts");
  // #when it's searched for the kit's default list
  const usesDefaults = source.includes("stellar-wallets-kit/modules/utils");
  // #then it doesn't use it
  assert.equal(usesDefaults, false);
});
