import { Keypair } from "@stellar/stellar-sdk";
import { fetchMessages, reattest } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import type { Hex } from "viem";
import { baseChain } from "./base.ts";
import type { Ports } from "./ports.ts";
import { stellarChain, vaultAllocator } from "./stellar.ts";

/** Both accounts only pay to deliver messages and apply rules. Neither can move anything out of a vault. */
export function testnetPorts(keeper: Keypair, relayerKey: Hex): Ports {
  const stellar = stellarChain(keeper);
  const base = baseChain(relayerKey);
  return {
    chain(domain) {
      if (domain === STELLAR.domain) return stellar;
      if (domain === BASE_SEPOLIA.domain) return base;
      throw new Error(`no adapter for CCTP domain ${domain}`);
    },
    allocator: vaultAllocator(keeper),
    messages: ({ sourceDomain, sourceTx }) => fetchMessages(sourceDomain, sourceTx),
    reattest,
  };
}
