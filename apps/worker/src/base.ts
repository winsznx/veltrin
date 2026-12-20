import { TransactionReceiptNotFoundError, encodeFunctionData, isAddressEqual, parseAbi, parseEventLogs, type Hex } from "viem";
import { base } from "@veltrin/chains/base";
import { sendPayingGasInUsdc } from "@veltrin/chains/gasless";
import { BASE_SEPOLIA } from "@veltrin/chains/network";
import type { Chain } from "./ports.ts";

const USED = 1n;

const abi = parseAbi([
  "function usedNonces(bytes32 nonce) view returns (uint256)",
  "function receiveMessage(bytes message, bytes attestation) returns (bool)",
  "event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)",
  "event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)",
]);

async function receiptOf(tx: string) {
  try {
    return await base.getTransactionReceipt({ hash: tx as Hex });
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return undefined;
    throw error;
  }
}

/** `relayerKey` pays for a mint only when Circle's forwarder has not delivered it. */
export function baseChain(relayerKey: Hex): Chain {
  return {
    height: () => base.getBlockNumber(),

    async lookUp(tx) {
      const receipt = await receiptOf(tx);
      if (!receipt) return "pending";
      return receipt.status === "success" ? "confirmed" : "failed";
    },

    isDelivered: async ({ nonce }) =>
      (await base.readContract({
        address: BASE_SEPOLIA.transmitter,
        abi,
        functionName: "usedNonces",
        args: [nonce],
      })) === USED,

    prepareMint: async (message, attestation) => ({
      hash: null,
      async send() {
        const data = encodeFunctionData({
          abi,
          functionName: "receiveMessage",
          args: [message as Hex, attestation as Hex],
        });
        await sendPayingGasInUsdc(relayerKey, [{ to: BASE_SEPOLIA.transmitter, data }]);
      },
    }),

    async readDelivery(tx, { nonce }) {
      const logs = parseEventLogs({ abi, logs: (await receiptOf(tx))?.logs ?? [] });
      const received = logs.findIndex(
        (log) =>
          log.eventName === "MessageReceived" &&
          isAddressEqual(log.address, BASE_SEPOLIA.transmitter) &&
          log.args.nonce === nonce,
      );
      // One transaction may carry several messages. Each mint is logged just before its own message.
      const mint = logs.slice(0, Math.max(received, 0)).at(-1);
      if (mint?.eventName !== "MintAndWithdraw" || !isAddressEqual(mint.address, BASE_SEPOLIA.messenger)) return undefined;
      if (!isAddressEqual(mint.args.mintToken, BASE_SEPOLIA.usdc)) return undefined;
      return { tx, recipient: mint.args.mintRecipient, amount: mint.args.amount };
    },
  };
}
