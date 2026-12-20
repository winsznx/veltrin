import { createPublicClient, erc20Abi, http, type Address } from "viem";
import { baseSepolia } from "viem/chains";
import { BASE_SEPOLIA } from "./network.ts";

export const base = createPublicClient({ chain: baseSepolia, transport: http(BASE_SEPOLIA.rpcUrl, { timeout: 15_000 }) });

export const baseUsdcBalance = (holder: Address) =>
  base.readContract({ address: BASE_SEPOLIA.usdc, abi: erc20Abi, functionName: "balanceOf", args: [holder] });
