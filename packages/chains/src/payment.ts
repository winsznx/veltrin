import { encodeFunctionData, erc20Abi, parseAbi, type Hex } from "viem";
import { FINALITY, feeForBps, type Speed } from "@veltrin/domain/finality";
import { contractBytes, forwarderHook } from "./cctp.ts";
import { sendPayingGasInUsdc } from "./gasless.ts";
import { minimumFeeBps } from "./iris.ts";
import { BASE_SEPOLIA, STELLAR } from "./network.ts";

/** Circle's fee can move between the quote and the burn. Unused headroom is never charged. */
const FEE_HEADROOM = 2n;

const messengerAbi = parseAbi([
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
]);

/** Pays a Stellar collection from Base. Returns the burn's transaction hash. */
export async function payCollection(payerKey: Hex, amount: bigint, collection: string, speed: Speed): Promise<Hex> {
  const { threshold } = FINALITY[speed];
  const bps = await minimumFeeBps(BASE_SEPOLIA.domain, STELLAR.domain, threshold);
  const maxFee = feeForBps(amount, bps) * FEE_HEADROOM;
  const forwarder = contractBytes(STELLAR.forwarder);
  return sendPayingGasInUsdc(payerKey, [
    {
      to: BASE_SEPOLIA.usdc,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [BASE_SEPOLIA.messenger, amount] }),
    },
    {
      to: BASE_SEPOLIA.messenger,
      data: encodeFunctionData({
        abi: messengerAbi,
        functionName: "depositForBurnWithHook",
        args: [amount, STELLAR.domain, forwarder, BASE_SEPOLIA.usdc, forwarder, maxFee, threshold, forwarderHook(collection)],
      }),
    },
  ]);
}
