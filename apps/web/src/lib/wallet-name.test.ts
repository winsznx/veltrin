import assert from "node:assert/strict";
import { test } from "node:test";
import { listedWalletName } from "./wallet-name.ts";

test("Varial is listed with the name it had before", () => {
  // #given the wallet the kit reports as Varial
  const wallet = { id: "varial", name: "Varial" };
  // #when a wallet list names it
  const name = listedWalletName(wallet);
  // #then someone who knows it as Freighter can find it
  assert.equal(name, "Varial (formerly Freighter)");
});

test("a wallet that was never renamed keeps its own name", () => {
  // #given a wallet with no former name
  const wallet = { id: "hana", name: "Hana Wallet" };
  // #when a wallet list names it
  const name = listedWalletName(wallet);
  // #then the name is unchanged
  assert.equal(name, "Hana Wallet");
});
