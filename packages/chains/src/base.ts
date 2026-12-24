import type { Address } from "viem";
import { evmClient, usdcBalance } from "./evm.ts";
import { EVM_CHAINS } from "./registry.ts";

export const base = evmClient(EVM_CHAINS["base-sepolia"]);

export const baseUsdcBalance = (holder: Address): Promise<bigint> => usdcBalance(EVM_CHAINS["base-sepolia"], holder);
