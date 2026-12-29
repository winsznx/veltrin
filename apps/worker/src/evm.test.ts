import assert from "node:assert/strict";
import { test } from "node:test";
import { createPublicClient, custom, encodeAbiParameters, toHex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { arbitrumSepolia } from "viem/chains";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import { evmChainPort } from "./evm.ts";

/** Arbitrum's two block numbers: its own, from eth_blockNumber, and the L1 block a contract reads as block.number. */
const ARBITRUM_BLOCK = 230_000_000n;
const L1_BLOCK = 9_900_000n;

test("on Arbitrum the worker holds an attestation's expiry against the L1 block a contract reads, not Arbitrum's own", async () => {
  // #given an RPC that answers eth_blockNumber with Arbitrum's block and a contract call with the L1 block
  const client = createPublicClient({
    chain: arbitrumSepolia,
    transport: custom({
      request: async ({ method }: { method: string }) => {
        if (method === "eth_blockNumber") return toHex(ARBITRUM_BLOCK);
        if (method === "eth_call") return encodeAbiParameters([{ type: "uint256" }], [L1_BLOCK]);
        throw new Error(`unexpected ${method}`);
      },
    }),
  });
  const port = evmChainPort(EVM_CHAINS["arbitrum-sepolia"], generatePrivateKey(), client);

  // #when the worker reads the chain's height
  const height = await port.height();

  // #then it's the L1 block
  assert.equal(height, L1_BLOCK);
});
