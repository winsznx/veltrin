import assert from "node:assert/strict";
import { test } from "node:test";
import { listed, reachOf } from "./wallet-list.ts";

const wallet = (id: string, isAvailable: boolean) => ({ id, name: id, isAvailable });

test("MetaMask is left out, since it signs only on mainnet", () => {
  // #given MetaMask, which the kit always offers, beside a wallet that signs on testnet
  const wallets = [wallet("metamask", true), wallet("varial", true)];
  // #when the wallets are listed
  const ids = listed(wallets).map(({ id }) => id);
  // #then only the testnet one is offered
  assert.deepEqual(ids, ["varial"]);
});

test("a wallet that runs on its own site isn't called detected", () => {
  // #given Albedo, which the kit calls available in every browser
  // #when its reach is read
  // #then it's a web wallet, not one found here
  assert.equal(reachOf(wallet("albedo", true)), "web");
});

test("the tested wallet comes first when it's installed, and wallets on the web after the installed ones", () => {
  // #given an untested extension, the tested one, a web wallet and one that isn't installed
  const wallets = [wallet("albedo", true), wallet("bitget", false), wallet("hana", true), wallet("varial", true)];
  // #when the wallets are listed
  const ids = listed(wallets).map(({ id }) => id);
  // #then installed ones lead, the tested one first
  assert.deepEqual(ids, ["varial", "hana", "albedo", "bitget"]);
});

test("a tested wallet that isn't installed comes before the untested ones on the web and to install", () => {
  // #given no wallet installed
  const wallets = [wallet("albedo", true), wallet("bitget", false), wallet("varial", false)];
  // #when the wallets are listed
  const ids = listed(wallets).map(({ id }) => id);
  // #then the tested one leads
  assert.deepEqual(ids, ["varial", "albedo", "bitget"]);
});
