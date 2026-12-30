import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { EVM_CHAINS, inboundSpeed, incomeChains, payoutChains } from "./registry.ts";

const REPO = new URL("../../../", import.meta.url);

test("every offered direction points at committed evidence of a transfer on that chain", async () => {
  // #given each chain's proof for each direction it offers
  for (const chain of Object.values(EVM_CHAINS)) {
    for (const proof of [chain.proof.payout, chain.proof.income]) {
      if (proof === null) continue;

      // #when the evidence file is read
      const text = await readFile(new URL(proof, REPO), "utf8");

      // #then it is committed JSON holding at least one EVM transaction hash, the mint or the burn there
      assert.doesNotThrow(() => JSON.parse(text), `${proof} isn't JSON`);
      assert.match(text, /"0x[0-9a-fA-F]{64}"/, `${proof} holds no ${chain.name} transaction`);
    }
  }
});

test("a chain without proof for a direction isn't offered for it", () => {
  // #then the offered lists are exactly the chains with proof
  assert.deepEqual(payoutChains().map(({ key }) => key), Object.values(EVM_CHAINS).filter(({ proof }) => proof.payout).map(({ key }) => key));
  assert.deepEqual(incomeChains().map(({ key }) => key), Object.values(EVM_CHAINS).filter(({ proof }) => proof.income).map(({ key }) => key));
});

test("payments ask for Fast Transfer only from the chains Circle offers it from", () => {
  // #then Polygon alone goes the standard way, as Circle's supported chains list has it
  assert.deepEqual(Object.fromEntries(Object.values(EVM_CHAINS).map((chain) => [chain.key, inboundSpeed(chain)])), {
    "base-sepolia": "fast",
    "ethereum-sepolia": "fast",
    "arbitrum-sepolia": "fast",
    "polygon-amoy": "standard",
  });
});
