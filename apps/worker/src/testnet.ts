import { Keypair } from "@stellar/stellar-sdk";
import { fetchMessages, reattest } from "@veltrin/chains/iris";
import { STELLAR } from "@veltrin/chains/network";
import { EVM_CHAINS } from "@veltrin/chains/registry";
import type { Hex } from "viem";
import { evmChainPort } from "./evm.ts";
import type { ChainPorts } from "./ports.ts";
import { stellarChain, vaultAllocator } from "./stellar.ts";

/**
 * Both accounts only pay to deliver messages and apply rules. Neither can move anything out of a vault.
 * The worker follows every chain in the registry, proven or not, so a payout made to prove one still settles.
 */
export function testnetPorts(keeper: Keypair, relayerKey: Hex): ChainPorts {
  const adapters = new Map([
    [STELLAR.domain, stellarChain(keeper)],
    ...Object.values(EVM_CHAINS).map((chain) => [chain.domain, evmChainPort(chain, relayerKey)] as const),
  ]);
  return {
    chain(domain) {
      const adapter = adapters.get(domain);
      if (!adapter) throw new Error(`no adapter for CCTP domain ${domain}`);
      return adapter;
    },
    allocator: vaultAllocator(keeper),
    messages: ({ sourceDomain, sourceTx }) => fetchMessages(sourceDomain, sourceTx),
    reattest,
  };
}
