import { createPublicClient, erc20Abi, http, type Address, type Chain, type PublicClient } from "viem";
import { arbitrumSepolia, baseSepolia, sepolia } from "viem/chains";
import { type EvmChain, type EvmChainKey } from "./registry.ts";

const VIEM_CHAINS: Record<EvmChainKey, Chain> = {
  "base-sepolia": baseSepolia,
  "ethereum-sepolia": sepolia,
  "arbitrum-sepolia": arbitrumSepolia,
};

const clients = new Map<EvmChainKey, PublicClient>();

/** One read client per chain, on the RPC the registry names. */
export function evmClient(chain: EvmChain): PublicClient {
  let client = clients.get(chain.key);
  if (!client) {
    client = createPublicClient({ chain: VIEM_CHAINS[chain.key], transport: http(chain.rpcUrl, { timeout: 15_000 }) });
    clients.set(chain.key, client);
  }
  return client;
}

export const usdcBalance = (chain: EvmChain, holder: Address): Promise<bigint> =>
  evmClient(chain).readContract({ address: chain.usdc, abi: erc20Abi, functionName: "balanceOf", args: [holder] });
