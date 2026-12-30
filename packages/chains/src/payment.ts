import { TransactionReceiptNotFoundError, encodeFunctionData, erc20Abi, isAddressEqual, parseAbi, parseEventLogs, type Address, type Hex, type TransactionReceipt } from "viem";
import { FEE_HEADROOM, FINALITY, feeForBps, invoiceBurn, type Speed } from "@veltrin/domain/finality";
import { evmClient } from "./evm.ts";
import { contractBytes, forwarderHook } from "./cctp.ts";
import { sendPayingGasInUsdc } from "./gasless.ts";
import { minimumFeeBps } from "./iris.ts";
import { STELLAR } from "./network.ts";
import { EVM_CHAINS, type EvmChain } from "./registry.ts";

const BASE = EVM_CHAINS["base-sepolia"];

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

function burnInto(source: EvmChain, collection: string, burn: bigint, maxFee: bigint, speed: Speed): CollectionPayment {
  const { threshold } = FINALITY[speed];
  const forwarder = contractBytes(STELLAR.forwarder);
  return {
    burn,
    maxFee,
    calls: [
      {
        to: source.usdc,
        data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [source.messenger, burn] }),
      },
      {
        to: source.messenger,
        data: encodeFunctionData({
          abi: messengerAbi,
          functionName: "depositForBurnWithHook",
          args: [burn, STELLAR.domain, forwarder, source.usdc, forwarder, maxFee, threshold, forwarderHook(collection)],
        }),
      },
    ],
  };
}

/** The two calls on `source` that burn exactly `amount` into a Stellar collection through Circle's forwarder. */
export async function collectionPayment(amount: bigint, collection: string, speed: Speed, source: EvmChain = BASE): Promise<CollectionPayment> {
  const bps = await minimumFeeBps(source.domain, STELLAR.domain, FINALITY[speed].threshold);
  return burnInto(source, collection, amount, feeForBps(amount, bps) * FEE_HEADROOM, speed);
}

/** The two calls on `source` that pay an invoice in full: the payer covers Circle's fee on top of `amount`. */
export async function invoicePayment(amount: bigint, collection: string, speed: Speed, source: EvmChain = BASE): Promise<CollectionPayment> {
  const bps = await minimumFeeBps(source.domain, STELLAR.domain, FINALITY[speed].threshold);
  const { burn, maxFee } = invoiceBurn(amount, bps);
  return burnInto(source, collection, burn, maxFee, speed);
}

/** Pays a Stellar collection from `source`. Returns the burn's transaction hash. */
export async function payCollection(payerKey: Hex, amount: bigint, collection: string, speed: Speed, source: EvmChain = BASE): Promise<Hex> {
  const { calls } = await collectionPayment(amount, collection, speed, source);
  return sendPayingGasInUsdc(payerKey, calls, source);
}

/** Pays an invoice in full from `source`, fee included. Returns the burn's transaction hash. */
export async function payInvoice(payerKey: Hex, amount: bigint, collection: string, speed: Speed, source: EvmChain = BASE): Promise<Hex> {
  const { calls } = await invoicePayment(amount, collection, speed, source);
  return sendPayingGasInUsdc(payerKey, calls, source);
}

export type BurnReading =
  | { status: "pending" | "failed" | "not_a_payment" }
  | { status: "burned"; amount: bigint; speed: Speed; depositor: Address };

/** The one read `readCollectionBurn` makes, so a saved receipt can stand in for the chain. */
export interface ReceiptReader {
  getTransactionReceipt(args: { hash: Hex }): Promise<Pick<TransactionReceipt, "status" | "logs">>;
}

/**
 * What a transaction on `source` did for `collection`: a confirmed burn of that chain's USDC headed
 * to Stellar, minted to the forwarder and relayed only by it, with this collection in its hook, or
 * why it isn't one.
 */
export async function readCollectionBurn(tx: Hex, collection: string, source: EvmChain = BASE, client: ReceiptReader = evmClient(source)): Promise<BurnReading> {
  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: tx });
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return { status: "pending" };
    throw error;
  }
  if (receipt.status !== "success") return { status: "failed" };
  const hook = forwarderHook(collection).toLowerCase();
  const forwarder = contractBytes(STELLAR.forwarder).toLowerCase();
  const burn = parseEventLogs({ abi: messengerAbi, eventName: "DepositForBurn", logs: receipt.logs }).find(
    ({ address, args }) =>
      isAddressEqual(address, source.messenger) &&
      isAddressEqual(args.burnToken, source.usdc) &&
      args.destinationDomain === STELLAR.domain &&
      args.mintRecipient.toLowerCase() === forwarder &&
      args.destinationCaller.toLowerCase() === forwarder &&
      args.hookData.toLowerCase() === hook,
  );
  if (!burn) return { status: "not_a_payment" };
  const speed = source.offersFast && burn.args.minFinalityThreshold <= FINALITY.fast.threshold ? "fast" : "standard";
  return { status: "burned", amount: burn.args.amount, speed, depositor: burn.args.depositor };
}
