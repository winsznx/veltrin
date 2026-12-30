import { StrKey } from "@stellar/stellar-sdk";
import { bytesToHex, getAddress, hexToBytes, padHex, stringToHex, type Address, type Hex } from "viem";
import { assert } from "./util.ts";

const HEADER_BYTES = 148;
const BODY_FIXED_BYTES = 228;
const WORD = 32;

export interface CctpMessage {
  sourceDomain: number;
  destinationDomain: number;
  nonce: Hex;
  destinationCaller: Hex;
  finalityExecuted: number;
  burnToken: Hex;
  mintRecipient: Hex;
  amount: bigint;
  sender: Hex;
  feeExecuted: bigint;
  /** Destination block after which the attestation is refused. Zero means never. */
  expirationBlock: bigint;
  hookData: Hex;
}

/** Decodes a CCTP v2 burn message. All amounts are in CCTP's six-decimal units. */
export function decodeMessage(message: Hex): CctpMessage {
  const bytes = hexToBytes(message);
  assert(bytes.length >= HEADER_BYTES + BODY_FIXED_BYTES, "CCTP message is too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const word = (offset: number) => bytesToHex(bytes.subarray(offset, offset + WORD));
  const body = (offset: number) => word(HEADER_BYTES + offset);
  return {
    sourceDomain: view.getUint32(4),
    destinationDomain: view.getUint32(8),
    nonce: word(12),
    destinationCaller: word(108),
    finalityExecuted: view.getUint32(144),
    burnToken: body(4),
    mintRecipient: body(36),
    amount: BigInt(body(68)),
    sender: body(100),
    feeExecuted: BigInt(body(164)),
    expirationBlock: BigInt(body(196)),
    hookData: bytesToHex(bytes.subarray(HEADER_BYTES + BODY_FIXED_BYTES)),
  };
}

/** Asks Circle to submit the destination mint: "cctp-forward", padded with zeros. */
export const CIRCLE_FORWARD_HOOK: Hex = padHex(stringToHex("cctp-forward"), { size: WORD, dir: "right" });

const HOOK_LENGTH_OFFSET = 28;

/** What Circle's Stellar forwarder reads: a zeroed header, the length, then the strkey as text. */
export function forwarderHook(recipient: string): Hex {
  assert(StrKey.isValidContract(recipient) || StrKey.isValidEd25519PublicKey(recipient), "unsupported recipient");
  const text = new TextEncoder().encode(recipient);
  const hook = new Uint8Array(WORD + text.length);
  new DataView(hook.buffer).setUint32(HOOK_LENGTH_OFFSET, text.length);
  hook.set(text, WORD);
  return bytesToHex(hook);
}

/** The Stellar address a forwarder hook names, or nothing if the bytes aren't such a hook. */
export function hookRecipient(hook: Hex): string | undefined {
  const bytes = hexToBytes(hook);
  if (bytes.length <= WORD) return undefined;
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(HOOK_LENGTH_OFFSET);
  const recipient = new TextDecoder().decode(bytes.subarray(WORD, WORD + length));
  const isAddress = StrKey.isValidContract(recipient) || StrKey.isValidEd25519PublicKey(recipient);
  return isAddress && forwarderHook(recipient) === hook.toLowerCase() ? recipient : undefined;
}

export const contractBytes = (contract: string): Hex => bytesToHex(StrKey.decodeContract(contract));
export const evmBytes = (address: Address): Hex => `0x${getAddress(address).slice(2).toLowerCase().padStart(64, "0")}`;
