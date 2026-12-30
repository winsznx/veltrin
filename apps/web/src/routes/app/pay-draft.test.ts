import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chain } from "../../lib/api.ts";
import { chainList, readAmount, readRecipient, trimZeros } from "./pay-draft.ts";

const LOWER = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const CHECKSUMMED = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

test("an address in small letters is read with its checksum", () => {
  // #then the owner reviews the checksummed form
  assert.deepEqual(readRecipient(` ${LOWER} `), { address: CHECKSUMMED, error: null });
});

for (const [what, typed, error] of [
  ["nothing", "", /Enter the recipient's address/],
  ["a Stellar address", "GDWBXQ7DVCSRNUTFG647JPTO4UI3U6GQR3KP4G4ZQES2J6SJZH2OZDYU", /isn't an EVM address/],
  ["capitals that break the checksum", CHECKSUMMED.replace("CbD", "cBD"), /checksum/],
] as const)
  test(`the recipient field refuses ${what}`, () => {
    // #then it says why
    assert.match(readRecipient(typed).error ?? "", error);
  });

test("an amount is above zero, has at most six decimals and stops at a million", () => {
  // #given amounts on each side of every limit
  const typed = ["0.000001", "1000000", "", "0", "1.0000001", "1000000.01", "1e3"];
  // #then only those inside them pass
  assert.deepEqual(typed.map((value) => readAmount(value) === null), [true, true, false, false, false, false, false]);
});

test("the chains read as a list", () => {
  // #given three chains, then one
  const chains = ["Base Sepolia", "Arbitrum Sepolia", "Polygon PoS Amoy"].map((name) => ({ name }) as Chain);
  // #then the last is joined with or
  assert.deepEqual([chainList(chains), chainList(chains.slice(0, 1))], ["Base, Arbitrum or Polygon PoS Amoy", "Base"]);
});

test("only zeros after the point are trimmed", () => {
  // #then whole numbers keep theirs
  assert.deepEqual(["100", "12.5000000", "100.0000000"].map(trimZeros), ["100", "12.5", "100"]);
});
