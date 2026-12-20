import { BASE_SEPOLIA, STELLAR } from "@veltrin/chains/network";
import { fundsState } from "@veltrin/domain/transfer";
import type { Transfer, TransferEvent } from "@veltrin/store/transfers";

const CHAINS: Record<number, { name: string; transaction: (hash: string) => string }> = {
  [STELLAR.domain]: {
    name: "Stellar testnet",
    transaction: (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  },
  [BASE_SEPOLIA.domain]: {
    name: "Base Sepolia",
    transaction: (hash) => `https://sepolia.basescan.org/tx/${hash}`,
  },
};

const ONE_USDC = 1_000_000n;
const DECIMALS = 6;

/** Exact decimal text, never a float. */
export function formatUsdc(units: bigint): string {
  const fraction = (units % ONE_USDC).toString().padStart(DECIMALS, "0");
  return `${units / ONE_USDC}.${fraction}`;
}

function transactionOn(domain: number, hash: string) {
  const chain = CHAINS[domain];
  if (!chain) throw new Error(`no explorer for CCTP domain ${domain}`);
  return { chain: chain.name, hash, url: chain.transaction(hash) };
}

/** What a person needs to see and check for themselves, with nothing claimed before it is proven. */
export function receiptFor(transfer: Transfer, events: TransferEvent[]) {
  const { sourceDomain, destinationDomain, sourceTx, destinationTx, allocationTx, amount, delivered } = transfer;
  const isDelivered = fundsState(transfer.state) === "delivered";
  return {
    id: transfer.id,
    direction: transfer.direction,
    speed: transfer.speed,
    state: transfer.state,
    funds: fundsState(transfer.state),
    problem: transfer.problem,
    recipient: transfer.recipient,
    sent: amount === null ? null : formatUsdc(amount),
    delivered: delivered === null ? null : formatUsdc(delivered),
    fee: amount === null || delivered === null ? null : formatUsdc(amount - delivered),
    transactions: {
      burn: transactionOn(sourceDomain, sourceTx),
      mint: isDelivered && destinationTx ? transactionOn(destinationDomain, destinationTx) : null,
      allocation: transfer.state === "RECONCILED" && allocationTx ? transactionOn(STELLAR.domain, allocationTx) : null,
    },
    /** Stellar units, seven decimals, exactly as the vault reported them. */
    allocation: transfer.allocation,
    timeline: events.map(({ to, at }) => ({ state: to, at: at.toISOString() })),
  };
}
