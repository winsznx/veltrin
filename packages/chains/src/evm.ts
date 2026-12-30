import { TransactionReceiptNotFoundError, createPublicClient, erc20Abi, fallback, http, type Address, type Chain, type Hex, type PublicClient, type TransactionReceipt, type Transport } from "viem";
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

const RPC_TIMEOUT_MS = 15_000;

/** The registry's RPC for a chain, and its backup for whatever that one fails to answer. */
export const evmTransport = ({ rpcUrl, backupRpcUrl }: EvmChain): Transport => fallback([http(rpcUrl, { timeout: RPC_TIMEOUT_MS }), http(backupRpcUrl, { timeout: RPC_TIMEOUT_MS })]);

const clients = new Map<EvmChainKey, PublicClient>();

/** One read client per chain, on the RPCs the registry names. */
export function evmClient(chain: EvmChain): PublicClient {
  let client = clients.get(chain.key);
  if (!client) {
    client = createPublicClient({ chain: viemChain(chain), transport: evmTransport(chain) });
    clients.set(chain.key, client);
  }
  return client;
}

/** The one read a receipt lookup makes, so a saved receipt can stand in for the chain. */
export interface ReceiptReader<Receipt = TransactionReceipt> {
  getTransactionReceipt(args: { hash: Hex }): Promise<Receipt>;
}

const backupClient = (chain: EvmChain): PublicClient => createPublicClient({ chain: viemChain(chain), transport: http(chain.backupRpcUrl, { timeout: RPC_TIMEOUT_MS }) });

/**
 * A transaction's receipt, or nothing if no RPC has one. Ethereum Sepolia's first RPC forgets receipts
 * after about a day and a half and answers as if the transaction never was, so the backup is asked too.
 */
export async function findReceipt<Receipt = TransactionReceipt>(hash: Hex, readers: readonly ReceiptReader<Receipt>[]): Promise<Receipt | undefined> {
  for (const reader of readers) {
    try {
      return await reader.getTransactionReceipt({ hash });
    } catch (error) {
      if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
    }
  }
  return undefined;
}

/** Where a chain's receipts are looked for, in order. */
export const receiptReaders = (chain: EvmChain): PublicClient[] => [evmClient(chain), backupClient(chain)];

export const usdcBalance = (chain: EvmChain, holder: Address): Promise<bigint> =>
  evmClient(chain).readContract({ address: chain.usdc, abi: erc20Abi, functionName: "balanceOf", args: [holder] });
