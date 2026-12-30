import { DEFAULT_INBOUND_SPEED, type Speed } from "@veltrin/domain/finality";

/**
 * Every chain a Veltrin vault pays to or is paid from, with Circle's official testnet addresses.
 * A direction is offered only once a real transfer on it is committed under `evidence/`: the
 * planner, the API, the pay screen, receipts and the landing all read `payoutChains` and
 * `incomeChains` from here, so an unproven chain can't appear anywhere.
 */
export type EvmChainKey = "base-sepolia" | "ethereum-sepolia" | "arbitrum-sepolia" | "polygon-amoy";

export interface EvmChain {
  key: EvmChainKey;
  name: string;
  /** Circle's CCTP domain. */
  domain: number;
  chainId: number;
  rpcUrl: string;
  /** Another provider's keyless RPC, asked when `rpcUrl` fails and for receipts it no longer keeps. */
  backupRpcUrl: string;
  usdc: `0x${string}`;
  /** CCTP V2 TokenMessengerV2 and MessageTransmitterV2, the same address on every testnet. */
  messenger: `0x${string}`;
  transmitter: `0x${string}`;
  explorer: string;
  /** Where the chain's own project, or ethereum.org for Arbitrum, which has no list of its own, says to get test gas. */
  gasFaucet: string;
  /** Whether Circle offers Fast Transfer from here. A chain without it attests at its own finality, whatever a burn asks for. */
  offersFast: boolean;
  /** The committed evidence for each direction, or null while it is unproven and not offered. */
  proof: { payout: string | null; income: string | null };
  /**
   * What a gasless call signs as its preVerificationGas, in basis points of the bundler's own
   * estimate. 10,000 signs the estimate unchanged.
   */
  preVerificationGasBps: number;
}

const MESSENGER = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
const TRANSMITTER = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275";

export const EVM_CHAINS: Record<EvmChainKey, EvmChain> = {
  "base-sepolia": {
    key: "base-sepolia",
    name: "Base Sepolia",
    domain: 6,
    chainId: 84_532,
    rpcUrl: "https://sepolia.base.org",
    backupRpcUrl: "https://base-sepolia-rpc.publicnode.com",
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    messenger: MESSENGER,
    transmitter: TRANSMITTER,
    explorer: "https://sepolia.basescan.org",
    gasFaucet: "https://docs.base.org/get-started/get-funds",
    offersFast: true,
    proof: { payout: "evidence/gate-zero/G0.3.json", income: "evidence/gate-zero/G0.4-fast.json" },
    preVerificationGasBps: 10_000,
  },
  "ethereum-sepolia": {
    key: "ethereum-sepolia",
    name: "Ethereum Sepolia",
    domain: 0,
    chainId: 11_155_111,
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    backupRpcUrl: "https://sepolia.gateway.tenderly.co",
    usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    messenger: MESSENGER,
    transmitter: TRANSMITTER,
    explorer: "https://sepolia.etherscan.io",
    gasFaucet: "https://ethereum.org/developers/docs/networks/#sepolia",
    offersFast: true,
    proof: { payout: "evidence/chains/ethereum-sepolia-payout.json", income: "evidence/chains/ethereum-sepolia-income-c8738cdd856c.json" },
    // No margin got a gasless operation included here, so it signs the estimate. Pimlico's state-gas check
    // refused 110,876 and 127,508, its requirement rising about 0.95 for each unit signed, and at 277,190
    // it took the operation and then dropped it unmined
    // (evidence/chains/ethereum-sepolia-income-gasless-refused-c8738cdd856c.json).
    preVerificationGasBps: 10_000,
  },
  "arbitrum-sepolia": {
    key: "arbitrum-sepolia",
    name: "Arbitrum Sepolia",
    domain: 3,
    chainId: 421_614,
    rpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    backupRpcUrl: "https://arbitrum-sepolia-rpc.publicnode.com",
    usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
    messenger: MESSENGER,
    transmitter: TRANSMITTER,
    explorer: "https://sepolia.arbiscan.io",
    gasFaucet: "https://ethereum.org/developers/docs/networks/#arbitrum-sepolia",
    offersFast: true,
    proof: { payout: "evidence/chains/arbitrum-sepolia-payout.json", income: "evidence/chains/arbitrum-sepolia-income.json" },
    preVerificationGasBps: 10_000,
  },
  "polygon-amoy": {
    key: "polygon-amoy",
    name: "Polygon PoS Amoy",
    domain: 7,
    chainId: 80_002,
    rpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com",
    backupRpcUrl: "https://polygon-amoy.gateway.tenderly.co",
    usdc: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582",
    messenger: MESSENGER,
    transmitter: TRANSMITTER,
    explorer: "https://amoy.polygonscan.com",
    gasFaucet: "https://faucet.polygon.technology",
    offersFast: false,
    proof: { payout: "evidence/chains/polygon-amoy-payout-c8738cdd856c.json", income: "evidence/chains/polygon-amoy-income-c8738cdd856c.json" },
    preVerificationGasBps: 10_000,
  },
};

const ALL = Object.values(EVM_CHAINS);

/** Chains a vault may pay out to. */
export const payoutChains = (): EvmChain[] => ALL.filter(({ proof }) => proof.payout !== null);

/** Chains an invoice may be paid from. */
export const incomeChains = (): EvmChain[] => ALL.filter(({ proof }) => proof.income !== null);

/** The speed a payment from `chain` asks Circle for. Polygon has no Fast Transfer, and finishes in seconds without it. */
export const inboundSpeed = ({ offersFast }: EvmChain): Speed => (offersFast ? DEFAULT_INBOUND_SPEED : "standard");

export function evmChainByDomain(domain: number): EvmChain | undefined {
  return ALL.find((chain) => chain.domain === domain);
}

export function evmChain(key: string): EvmChain | undefined {
  return ALL.find((chain) => chain.key === key);
}
