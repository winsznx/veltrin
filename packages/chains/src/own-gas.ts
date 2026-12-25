import { createWalletClient, http, type Call, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { evmClient, viemChain } from "./evm.ts";
import { type EvmChain } from "./registry.ts";

/** Ethereum Sepolia's twelve-second blocks can still take a few minutes when the network is busy. */
const RECEIPT_TIMEOUT_MS = 10 * 60_000;

export interface SentCall {
  hash: Hex;
  gasUsed: bigint;
  /** What the call cost in the chain's native token, eighteen decimals. */
  gasPaid: bigint;
}

/**
 * Sends `calls` on `chain` from the key's own address as plain transactions, one after the other,
 * paying gas in the chain's own ETH. It's what a browser wallet does at checkout.
 */
export async function sendPayingOwnGas(privateKey: Hex, calls: Call[], chain: EvmChain): Promise<SentCall[]> {
  const wallet = createWalletClient({ account: privateKeyToAccount(privateKey), chain: viemChain(chain), transport: http(chain.rpcUrl, { timeout: 15_000 }) });
  const client = evmClient(chain);
  const sent: SentCall[] = [];
  for (const call of calls) {
    const hash = await wallet.sendTransaction({ to: call.to, data: call.data, value: call.value });
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS });
    if (receipt.status !== "success") throw new Error(`${hash} reverted on ${chain.name}`);
    sent.push({ hash, gasUsed: receipt.gasUsed, gasPaid: receipt.gasUsed * receipt.effectiveGasPrice });
  }
  return sent;
}
