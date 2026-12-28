import { createPublicClient, erc20Abi, http, type Address, type Chain, type PublicClient } from "viem";
import { arbitrumSepolia, baseSepolia, polygonAmoy, sepolia } from "viem/chains";
import { type EvmChain, type EvmChainKey } from "./registry.ts";

const VIEM_CHAINS: Record<EvmChainKey, Chain> = {
  "base-sepolia": baseSepolia,
  "ethereum-sepolia": sepolia,
  "arbitrum-sepolia": arbitrumSepolia,
  "polygon-amoy": polygonAmoy,
};

/** viem's description of a registry chain, for clients that sign. */
export const viemChain = (chain: EvmChain): Chain => VIEM_CHAINS[chain.key];

/** What a chain's gas is paid in, for a wallet that has to add the chain. */
export const gasCurrency = (chain: EvmChain): Chain["nativeCurrency"] => viemChain(chain).nativeCurrency;

const clients = new Map<EvmChainKey, PublicClient>();

/** One read client per chain, on the RPC the registry names. */
export function evmClient(chain: EvmChain): PublicClient {
  let client = clients.get(chain.key);
  if (!client) {
    client = createPublicClient({ chain: viemChain(chain), transport: http(chain.rpcUrl, { timeout: 15_000 }) });
    clients.set(chain.key, client);
  }
  return client;
}

export const usdcBalance = (chain: EvmChain, holder: Address): Promise<bigint> =>
  evmClient(chain).readContract({ address: chain.usdc, abi: erc20Abi, functionName: "balanceOf", args: [holder] });
