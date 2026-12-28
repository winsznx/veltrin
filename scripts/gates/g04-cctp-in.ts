/** G0.4: USDC burned on Base Sepolia arrives at an invoice's C address through Circle's forwarder. */
import { Keypair } from "@stellar/stellar-sdk";
import { hexToBytes, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseUsdcBalance } from "@veltrin/chains/base";
import { decodeMessage, forwarderHook } from "@veltrin/chains/cctp";
import { allocate, invoiceId, openCollection, poolRepayment } from "@veltrin/chains/collection";
import { isAttested, waitForMessage } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { payCollection } from "@veltrin/chains/payment";
import { arg, invoke, summarize } from "@veltrin/chains/stellar";
import { balanceOf, toStellarUnits, vaultPool } from "@veltrin/chains/vault";
import { assert, requireEnv } from "@veltrin/chains/util";
import { DEFAULT_INBOUND_SPEED, FINALITY, type Speed } from "@veltrin/domain/finality";
import { record } from "./lib/evidence.ts";

const AMOUNT = 1_000_000n;
const TIMEOUT_MS = 45 * 60 * 1000;

const speed: Speed = process.argv[2] === "standard" ? "standard" : DEFAULT_INBOUND_SPEED;
const owner = Keypair.fromSecret(requireEnv("OWNER_SECRET"));
const keeper = Keypair.fromSecret(requireEnv("KEEPER_SECRET"));
const vault = requireEnv("VAULT_ID");
const pool = await vaultPool(owner, vault);
const payerKey = requireEnv("BASE_SECRET") as Hex;
const payer = privateKeyToAccount(payerKey).address;

const invoice = invoiceId(`g04-${speed}-${Date.now()}`);
const collection = await openCollection(owner, vault, invoice);
const hookData = forwarderHook(collection.address);

const payerBefore = await baseUsdcBalance(payer);
const burnHash = await payCollection(payerKey, AMOUNT, collection.address, speed);
const burnedAt = performance.now();
const gasPaid = payerBefore - (await baseUsdcBalance(payer)) - AMOUNT;
console.error(`burned on Base: ${burnHash}`);

const attested = await waitForMessage(BASE_SEPOLIA.domain, burnHash, TIMEOUT_MS, isAttested);
const attestedAt = performance.now();
const message = hexToBytes(attested.message);
const hookInMessage = decodeMessage(attested.message).hookData;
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

await record(`G0.4-${speed}`, {
  payer,
  collection: collection.address,
  burn: { hash: burnHash, amount: AMOUNT, finalityThreshold: FINALITY[speed].threshold, gasPaidInUsdc: gasPaid },
  hook: { sent: hookData, inAttestedMessage: hookInMessage },
  mint: summarize(mint),
  receivedStellarUnits: received,
  circleFee: AMOUNT - received / 10n,
  burnToAttestationMs: Math.round(attestedAt - burnedAt),
  attestationToMintMs: Math.round(mintedAt - attestedAt),
  allocation: {
    transaction: summarize(applied.receipt),
    split: applied.split,
    poolRepayment: poolRepayment(applied.receipt, pool),
  },
});
