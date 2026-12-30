import { encodeFunctionData, erc20Abi, isAddressEqual, parseAbi, parseEventLogs, type Address, type Hex, type Log, type PublicClient, type TransactionReceipt } from "viem";
import { FEE_HEADROOM, FINALITY, feeForBps, invoiceBurn, type Speed } from "@veltrin/domain/finality";
import { evmClient, findReceipt, receiptReaders, type ReceiptReader } from "./evm.ts";
import { contractBytes, forwarderHook, hookRecipient } from "./cctp.ts";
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

export type BurnReader = ReceiptReader<Pick<TransactionReceipt, "status" | "logs">>;

/**
 * What a transaction on `source` did for `collection`: a confirmed burn of that chain's USDC headed
 * to Stellar, minted to the forwarder and relayed only by it, with this collection in its hook, or
 * why it isn't one.
 */
export async function readCollectionBurn(tx: Hex, collection: string, source: EvmChain = BASE, ...readers: BurnReader[]): Promise<BurnReading> {
  const receipt = await findReceipt(tx, readers.length > 0 ? readers : receiptReaders(source));
  if (!receipt) return { status: "pending" };
  if (receipt.status !== "success") return { status: "failed" };
  const burn = parseEventLogs({ abi: messengerAbi, eventName: "DepositForBurn", logs: receipt.logs }).find((log) => paidInto(log, source) === collection);
  if (!burn) return { status: "not_a_payment" };
  return { status: "burned", amount: burn.args.amount, speed: speedOf(burn, source), depositor: burn.args.depositor };
}

type BurnLog = Pick<Log<bigint, number, false, (typeof messengerAbi)[1], true>, "address" | "args">;

/** The Stellar address a burn on `source` pays through Circle's forwarder, or nothing if it isn't such a payment. */
function paidInto({ address, args }: BurnLog, source: EvmChain): string | undefined {
  const forwarder = contractBytes(STELLAR.forwarder).toLowerCase();
  const forwarded =
    isAddressEqual(address, source.messenger) &&
    isAddressEqual(args.burnToken, source.usdc) &&
    args.destinationDomain === STELLAR.domain &&
    args.mintRecipient.toLowerCase() === forwarder &&
    args.destinationCaller.toLowerCase() === forwarder;
  return forwarded ? hookRecipient(args.hookData) : undefined;
}

const speedOf = ({ args }: BurnLog, source: EvmChain): Speed => (source.offersFast && args.minFinalityThreshold <= FINALITY.fast.threshold ? "fast" : "standard");

/** A burn found on its chain, whether or not anyone reported it. */
export interface FoundBurn {
  tx: Hex;
  /** The Stellar address it pays. */
  recipient: string;
  amount: bigint;
  speed: Speed;
}

/** The one read `burnsBetween` makes, so saved logs can stand in for the chain. */
export type LogReader = Pick<PublicClient, "getLogs">;

/** Every public RPC in the registry serves logs over at least this many blocks through one of a chain's two providers. */
const NARROWEST_RANGE = 1_250n;

/**
 * Every burn on `source` between two blocks, both included, that pays a Stellar address through Circle's
 * forwarder. Each provider has its own limit on how many blocks one request may cover, so a range that is
 * refused is read again in halves.
 */
export async function burnsBetween(source: EvmChain, fromBlock: bigint, toBlock: bigint, client: LogReader = evmClient(source)): Promise<FoundBurn[]> {
  let logs;
  try {
    logs = await client.getLogs({ address: source.messenger, event: messengerAbi[1], args: { burnToken: source.usdc }, fromBlock, toBlock, strict: true });
  } catch (error) {
    if (toBlock - fromBlock < NARROWEST_RANGE) throw error;
    const middle = (fromBlock + toBlock) / 2n;
    return [...(await burnsBetween(source, fromBlock, middle, client)), ...(await burnsBetween(source, middle + 1n, toBlock, client))];
  }
  return logs.flatMap((log) => {
    const recipient = paidInto(log, source);
    return recipient ? [{ tx: log.transactionHash, recipient, amount: log.args.amount, speed: speedOf(log, source) }] : [];
  });
}
