import assert from "node:assert/strict";
import { test } from "node:test";
import { gasCurrency } from "./evm.ts";
import { EVM_CHAINS } from "./registry.ts";

test("a wallet adding a chain is told the gas token that chain really uses", () => {
  // #given every chain in the registry
  // #when each is asked what its gas is paid in
  const symbols = Object.fromEntries(Object.values(EVM_CHAINS).map((chain) => [chain.key, gasCurrency(chain).symbol]));

  // #then the Sepolias pay in ETH and Polygon PoS Amoy in POL
  assert.deepEqual(symbols, { "base-sepolia": "ETH", "ethereum-sepolia": "ETH", "arbitrum-sepolia": "ETH", "polygon-amoy": "POL" });
});
