import { STELLAR } from "@veltrin/chains/network";
import { evmChainByDomain } from "@veltrin/chains/registry";
import type { Refusal, VaultEvent } from "@veltrin/store/chain-activity";
import { getAddress } from "viem";
import { formatUsdc, transactionOn } from "./receipt.ts";

const STELLAR_UNITS_PER_CCTP_UNIT = 10n;

interface PaidOutData {
  amount: string;
  borrowed: string;
  sold: string;
}

/** Stellar units, as the event stored them, shown as USDC. */
const usdc = (stellarUnits: string): string => formatUsdc(BigInt(stellarUnits) / STELLAR_UNITS_PER_CCTP_UNIT);

/**
 * A payout the vault published that no payment the app registered accounts for: the owner signed
 * the vault call some other way. The event proves the burn on Stellar. Nothing here follows the mint.
 */
export function payoutOutsideApp(event: VaultEvent) {
  const [, domain, recipient] = event.topics as [string, number, string];
  const evm = evmChainByDomain(domain);
  const { amount, borrowed, sold } = event.data as unknown as PaidOutData;
  return {
    kind: "payout" as const,
    id: event.id,
    madeOutsideApp: true as const,
    createdAt: event.at.toISOString(),
    direction: "out" as const,
    chain: evm ? { key: evm.key, name: evm.name } : null,
    /** The 32-byte CCTP recipient, read as the EVM address it holds in its last 20 bytes. */
    recipient: getAddress(`0x${recipient.slice(-40)}`),
    sent: usdc(amount),
    borrowed: usdc(borrowed),
    sold: usdc(sold),
    transaction: transactionOn(STELLAR.domain, event.txHash),
  };
}

/** A call to the vault that reached the ledger and failed. The app simulates first, so it never sends one. */
export function refusalOutsideApp(refusal: Refusal) {
  return {
    kind: "refusal" as const,
    id: refusal.txHash,
    madeOutsideApp: true as const,
    createdAt: refusal.at.toISOString(),
    call: refusal.call,
    signer: refusal.signer,
    byOwner: refusal.byOwner,
    result: refusal.result,
    transaction: transactionOn(STELLAR.domain, refusal.txHash),
  };
}
