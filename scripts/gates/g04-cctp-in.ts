/** G0.4: USDC burned on Base Sepolia arrives at an invoice's C address through Circle's forwarder. */
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { bytesToHex, encodeFunctionData, erc20Abi, hexToBytes, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { allocate, invoiceId, openCollection, poolRepayment } from "@veltrin/chains/collection";
import { sendPayingGasInUsdc } from "@veltrin/chains/gasless";
import { isAttested, waitForMessage } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, BLEND_POOL, STELLAR } from "@veltrin/chains/network";
import { arg, invoke, summarize } from "@veltrin/chains/stellar";
import { balanceOf, toStellarUnits } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { record } from "./lib/evidence.ts";

const AMOUNT = 1_000_000n;
const FAST = { name: "fast", threshold: 1000, maxFee: 1_000n };
const STANDARD = { name: "standard", threshold: 2000, maxFee: 0n };
const TIMEOUT_MS = 45 * 60 * 1000;

const HOOK_HEADER_BYTES = 32;
const HOOK_LENGTH_OFFSET = 28;
const MESSAGE_HOOK_OFFSET = 148 + 228;

const speed = process.argv[2] === "standard" ? STANDARD : FAST;
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const vault = requireEnv("VAULT_ID");
const payerKey = requireEnv("BASE_SECRET") as Hex;
const payer = privateKeyToAccount(payerKey).address;

/** The forwarder reads the recipient from here: a zeroed header, its length, then the strkey as text. */
function forwarderHook(recipient: string): Hex {
  const text = new TextEncoder().encode(recipient);
  const hook = new Uint8Array(HOOK_HEADER_BYTES + text.length);
  new DataView(hook.buffer).setUint32(HOOK_LENGTH_OFFSET, text.length);
  hook.set(text, HOOK_HEADER_BYTES);
  return bytesToHex(hook);
}

const invoice = invoiceId(`g04-${speed.name}-${Date.now()}`);
const collection = await openCollection(owner, vault, invoice);
const hookData = forwarderHook(collection.address);
const forwarder = bytesToHex(StrKey.decodeContract(STELLAR.forwarder));
const messengerAbi = parseAbi([
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
]);

const payerBefore = await baseUsdcBalance(payer);
const burnHash = await sendPayingGasInUsdc(payerKey, [
  {
    to: BASE_SEPOLIA.usdc,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [BASE_SEPOLIA.messenger, AMOUNT] }),
  },
  {
    to: BASE_SEPOLIA.messenger,
    data: encodeFunctionData({
      abi: messengerAbi,
      functionName: "depositForBurnWithHook",
      args: [AMOUNT, STELLAR.domain, forwarder, BASE_SEPOLIA.usdc, forwarder, speed.maxFee, speed.threshold, hookData],
    }),
  },
]);
const burnedAt = performance.now();
const gasPaid = payerBefore - (await baseUsdcBalance(payer)) - AMOUNT;
console.error(`burned on Base: ${burnHash}`);

const attested = await waitForMessage(BASE_SEPOLIA.domain, burnHash, TIMEOUT_MS, isAttested);
const attestedAt = performance.now();
const message = hexToBytes(attested.message);
const hookInMessage = bytesToHex(message.subarray(MESSAGE_HOOK_OFFSET));
assert(hookInMessage === hookData, "the attested message carries a different hook");

const mint = await invoke(keeper, {
  contract: STELLAR.forwarder,
  method: "mint_and_forward",
  args: [arg.bytes(message), arg.bytes(hexToBytes(attested.attestation))],
});
assert(mint.status === "SUCCESS", `${mint.hash} failed`);
const mintedAt = performance.now();
const received = await balanceOf(owner, STELLAR.usdc, collection.address);
assert(received > 0n && received <= toStellarUnits(AMOUNT), "the collection received the wrong amount");

const applied = await allocate(keeper, vault, invoice);

await record(`G0.4-${speed.name}`, {
  payer,
  collection: collection.address,
  burn: { hash: burnHash, amount: AMOUNT, finalityThreshold: speed.threshold, gasPaidInUsdc: gasPaid },
  hook: { sent: hookData, inAttestedMessage: hookInMessage },
  mint: summarize(mint),
  receivedStellarUnits: received,
  circleFee: AMOUNT - received / 10n,
  burnToAttestationMs: Math.round(attestedAt - burnedAt),
  attestationToMintMs: Math.round(mintedAt - attestedAt),
  allocation: {
    transaction: summarize(applied.receipt),
    split: applied.split,
    poolRepayment: poolRepayment(applied.receipt, BLEND_POOL),
  },
});
