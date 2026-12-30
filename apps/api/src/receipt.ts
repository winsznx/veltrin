import { STELLAR } from "@veltrin/chains/network";
import { EVM_CHAINS, evmChainByDomain } from "@veltrin/chains/registry";
import { fundsState, splitWarning } from "@veltrin/domain/transfer";
import type { Transfer, TransferEvent } from "@veltrin/store/transfers";
import { formatUnits } from "@veltrin/domain/units";

const CHAINS: Record<number, { name: string; transaction: (hash: string) => string }> = {
  [STELLAR.domain]: {
    name: "Stellar testnet",
    transaction: (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  },
  ...Object.fromEntries(
    Object.values(EVM_CHAINS).map(({ domain, name, explorer }) => [domain, { name, transaction: (hash: string) => `${explorer}/tx/${hash}` }]),
  ),
};

const CCTP_DECIMALS = 6;

export const formatUsdc = (units: bigint): string => formatUnits(units, CCTP_DECIMALS);

export function transactionOn(domain: number, hash: string) {
  const chain = CHAINS[domain];
  if (!chain) throw new Error(`no explorer for CCTP domain ${domain}`);
  return { chain: chain.name, hash, url: chain.transaction(hash) };
}

/** What a person needs to see and check for themselves, with nothing claimed before it is proven. */
export function receiptFor(transfer: Transfer, events: TransferEvent[], paymentsInAllocation = 1) {
  const { sourceDomain, destinationDomain, sourceTx, destinationTx, allocationTx, amount, delivered } = transfer;
  const funds = fundsState(transfer.state, delivered);
  const isDelivered = funds === "delivered";
  const evm = evmChainByDomain(transfer.direction === "out" ? destinationDomain : sourceDomain);
  return {
    id: transfer.id,
    direction: transfer.direction,
    /** The owner paid without the app, and the worker found the payout in the vault's events. */
    madeOutsideApp: transfer.madeOutsideApp,
    /** When the worker found a payout made outside the app and began following it. */
    followedAt: transfer.followedAt?.toISOString() ?? null,
    /** The EVM side of the payment: where a payout landed, or where income came from. */
    chain: evm ? { key: evm.key, name: evm.name } : null,
    /** Circle has no Fast Transfer from some chains, so a burn there that asked for it still went the standard way. */
    speed: evmChainByDomain(sourceDomain)?.offersFast === false ? "standard" : transfer.speed,
    state: transfer.state,
    funds,
    problem: transfer.problem,
    /** Why delivered income isn't split yet and what fixes it. The payment counts either way. */
    splitWarning: splitWarning(transfer),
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
    /** One allocate call can sweep several payments into an invoice. The split above is theirs together. */
    paymentsInAllocation,
    timeline: events.map(({ to, at }) => ({ state: to, at: at.toISOString() })),
  };
}
