import { TransactionReceiptNotFoundError, encodeFunctionData, erc20Abi, isAddressEqual, parseAbi, parseEventLogs, type Address, type Hex } from "viem";
import { FEE_HEADROOM, FINALITY, feeForBps, invoiceBurn, type Speed } from "@veltrin/domain/finality";
import { base } from "./base.ts";
import { contractBytes, forwarderHook } from "./cctp.ts";
import { sendPayingGasInUsdc } from "./gasless.ts";
import { minimumFeeBps } from "./iris.ts";
import { BASE_SEPOLIA, STELLAR } from "./network.ts";

const messengerAbi = parseAbi([
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
  "event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)",
]);

export interface EvmCall {
  to: Address;
  data: Hex;
}

export interface CollectionPayment {
  /** Approve, then burn. A wallet sends them in this order. */
  calls: [EvmCall, EvmCall];
  /** What leaves the payer's wallet. */
  burn: bigint;
  maxFee: bigint;
}

function burnInto(collection: string, burn: bigint, maxFee: bigint, speed: Speed): CollectionPayment {
  const { threshold } = FINALITY[speed];
  const forwarder = contractBytes(STELLAR.forwarder);
  return {
    burn,
    maxFee,
    calls: [
      {
        to: BASE_SEPOLIA.usdc,
        data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [BASE_SEPOLIA.messenger, burn] }),
      },
      {
        to: BASE_SEPOLIA.messenger,
        data: encodeFunctionData({
          abi: messengerAbi,
          functionName: "depositForBurnWithHook",
          args: [burn, STELLAR.domain, forwarder, BASE_SEPOLIA.usdc, forwarder, maxFee, threshold, forwarderHook(collection)],
        }),
      },
    ],
  };
}

/** The two Base calls that burn exactly `amount` into a Stellar collection through Circle's forwarder. */
export async function collectionPayment(amount: bigint, collection: string, speed: Speed): Promise<CollectionPayment> {
  const bps = await minimumFeeBps(BASE_SEPOLIA.domain, STELLAR.domain, FINALITY[speed].threshold);
  return burnInto(collection, amount, feeForBps(amount, bps) * FEE_HEADROOM, speed);
}

/** The two Base calls that pay an invoice in full: the payer covers Circle's fee on top of `amount`. */
export async function invoicePayment(amount: bigint, collection: string, speed: Speed): Promise<CollectionPayment> {
  const bps = await minimumFeeBps(BASE_SEPOLIA.domain, STELLAR.domain, FINALITY[speed].threshold);
  const { burn, maxFee } = invoiceBurn(amount, bps);
  return burnInto(collection, burn, maxFee, speed);
}

/** Pays a Stellar collection from Base. Returns the burn's transaction hash. */
export async function payCollection(payerKey: Hex, amount: bigint, collection: string, speed: Speed): Promise<Hex> {
  const { calls } = await collectionPayment(amount, collection, speed);
  return sendPayingGasInUsdc(payerKey, calls);
}

/** Pays an invoice in full from Base, fee included. Returns the burn's transaction hash. */
export async function payInvoice(payerKey: Hex, amount: bigint, collection: string, speed: Speed): Promise<Hex> {
  const { calls } = await invoicePayment(amount, collection, speed);
  return sendPayingGasInUsdc(payerKey, calls);
}

export type BurnReading =
  | { status: "pending" | "failed" | "not_a_payment" }
  | { status: "burned"; amount: bigint; speed: Speed; depositor: Address };

/**
 * What a Base transaction did for `collection`: a confirmed burn of Base USDC headed to Stellar
 * through the forwarder with this collection in its hook, or why it isn't one.
 */
export async function readCollectionBurn(tx: Hex, collection: string): Promise<BurnReading> {
  let receipt;
  try {
    receipt = await base.getTransactionReceipt({ hash: tx });
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return { status: "pending" };
    throw error;
  }
  if (receipt.status !== "success") return { status: "failed" };
  const hook = forwarderHook(collection).toLowerCase();
  const burn = parseEventLogs({ abi: messengerAbi, eventName: "DepositForBurn", logs: receipt.logs }).find(
    ({ address, args }) =>
      isAddressEqual(address, BASE_SEPOLIA.messenger) &&
      isAddressEqual(args.burnToken, BASE_SEPOLIA.usdc) &&
      args.destinationDomain === STELLAR.domain &&
      args.hookData.toLowerCase() === hook,
  );
  if (!burn) return { status: "not_a_payment" };
  const speed = burn.args.minFinalityThreshold <= FINALITY.fast.threshold ? "fast" : "standard";
  return { status: "burned", amount: burn.args.amount, speed, depositor: burn.args.depositor };
}
