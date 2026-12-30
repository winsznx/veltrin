import { EVM_CHAINS } from "./registry.ts";

export const STELLAR = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  domain: 27,
  xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  messenger: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
  transmitter: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
  forwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
} as const;

/** Soroswap's testnet router and factory, from soroswap/core `public/testnet.contracts.json`. */
export const SOROSWAP = {
  router: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
  factory: "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY",
  /** The factory's XLM and Circle USDC pair. */
  xlmUsdcPair: "CCBX3NZTCQLQFSPG7HBOKL4P2RVPOPVFHDNRTOSCCJWBTPL2GHEH7RQS",
} as const;

/** The funded vault anyone can watch at /demo, without a wallet. */
export const DEMO_VAULT = "CAIETK7VGYYGYMBHSNQSU7QOMXSO3IF2CLANBPIDBZYJWYF4VRSFUE7X";

/** The price feeds the API can compare a pool's prices with before new credit. On a pool that reads Reflector, that leaves RedStone alone. */
export type PriceFeed = "Reflector" | "RedStone";

export interface BlendPool {
  address: string;
  /** The Blend release whose factory deployed it and whose backstop it's staked in. */
  version: "v2" | "v2.1";
  /**
   * Whose factory deployed it and whose backstop it's staked in: Blend's official testnet deployment, or
   * Veltrin's own deployment of Blend's code.
   */
  stack: "official" | "self-deployed";
  /** The feeds that read nothing this pool's oracle reads, so each is a real second opinion on it. */
  secondOpinions: readonly PriceFeed[];
  /** How many fresh second opinions credit against collateral needs here. A stablecoin always needs one. */
  collateralNeeds: number;
  /** A retired pool still serves the vaults already on it, to repay and withdraw, and lends them nothing new. */
  retired: boolean;
}

/** How a pool's prices are checked: which feeds are independent of its oracle, and how many collateral needs. */
export type SecondOpinions = Pick<BlendPool, "secondOpinions" | "collateralNeeds">;

/**
 * Blend's oracle-aggregator CC3HDO7L…OASQB reads Reflector's external USD feed, so on a pool priced
 * by it Reflector is the pool's own price, and RedStone is the one second opinion credit needs.
 */
export const ORACLE_AGGREGATOR: SecondOpinions = { secondOpinions: ["RedStone"], collateralNeeds: 1 };

/** Every Blend pool a Veltrin vault has been deployed on, so a vault on any of them can still be read. */
export const BLEND_POOLS: readonly BlendPool[] = [
  {
    // Deployed by Blend's official v2.1 factory and backed by Blend's official testnet backstop, priced by
    // Blend's oracle-aggregator over Reflector: evidence/blend/official-pool-v2.1.json.
    address: "CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM",
    version: "v2.1",
    stack: "official",
    ...ORACLE_AGGREGATOR,
    retired: false,
  },
  {
    // Veltrin's earlier deployment of Blend v2.1's contracts, with code matching Blend's own v2.1 deployment,
    // priced by the same aggregator: evidence/blend/pool-v2.1.json.
    address: "CDTNXULE7FLUTTCHDUN6ZPY5T2F4DUSLHDTCKUP45QYZGRGWWB6H4ALV",
    version: "v2.1",
    stack: "self-deployed",
    ...ORACLE_AGGREGATOR,
    retired: true,
  },
  {
    // Deployed by the official Blend v2 factory and lending Circle's testnet USDC, with its deployer's mock oracle.
    address: "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW",
    version: "v2",
    stack: "official",
    secondOpinions: ["Reflector", "RedStone"],
    collateralNeeds: 2,
    retired: true,
  },
];

/** The pool every new vault is deployed on. */
export const BLEND_POOL = "CB5IEISP2ALGPS6D7DU2IW2DFUVWSGFCMLL7RL4XNFFSCM7OTKTOAPNM";

export function blendPool(address: string): BlendPool | undefined {
  return BLEND_POOLS.find((pool) => pool.address === address);
}

/** Kept for the gate scripts, which predate the registry. */
export const BASE_SEPOLIA = EVM_CHAINS["base-sepolia"];

export const IRIS_URL = "https://iris-api-sandbox.circle.com";

/** Circle's permissionless paymaster for EntryPoint v0.8, which charges gas in USDC. The same address on every EVM chain in the registry. */
export const CIRCLE_PAYMASTER = "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966";
/** Pimlico's public bundler, which serves every testnet in the registry. */
export const PIMLICO_URL = "https://public.pimlico.io";

/**
 * The code every new Veltrin vault and collection runs, as `pnpm build:contracts` builds it with
 * Stellar CLI 30.0.1. `scripts/deploy.ts` refuses to deploy if the build gives other hashes.
 */
export const VAULT_WASM = "c8738cdd856c2b05e114edad99ed656c81bf1d7ff415dfdb5ee6866f7b585724";
export const COLLECTION_WASM = "dba4f5e1cbac9d4dd36f06abafd29f4cc485f6e078ae2dc004aa90b74afb8ad6";

/**
 * The first code whose sale worked on chain, built from commit 15b7b79 and deployed as
 * CBE4MCWSUKRHDZ3DOSKCKRAPNRLPJ34EIPZQTDQAG5WIEQZMVLETMTFT. It counts what a collection reports
 * having swept instead of its own balance change, and publishes no events for the owner's own
 * changes. Its entry points match the current code.
 */
export const SALE_VAULT_WASM = "15cc1aa8b5f4e9a88d2144f3011eef94df2ef739a11e6c693e2e20bab4385094";

/** The first vault code, built from commit eef167d, which the first demo vault still runs. It has no sale. */
export const FIRST_VAULT_WASM = "784bc0baf173d686b4b70028eeefa3bef76c9ad19b0bf48e158f058db6406975";
export const FIRST_COLLECTION_WASM = "cc935379abd51cfb9cbd29419527d5833242b7b96a7be72f7aa2144abcc27265";

/**
 * The first selling code, deployed as CB37XSPUBCSSC7YP7QE3FANYIYOHUC3PMWIQ66BY6VX2DAKAXWOVL23A. Its release
 * build read the vault's USDC balance between authorising the router's transfer and the swap, so
 * every sale failed on chain. No commit builds it: it came from a stale `target/`. Its other entry
 * points match the current code, so the API serves it for everything but the sale.
 */
export const BROKEN_SALE_VAULT_WASM = "d5286a90cc605fb082c4143f29660c2c6743d66f1c55bccf2f6a4db015bc6821";

/**
 * The policy a smart account adds to a rule so a scheduler signer may call one function of its vault
 * within limits, as `pnpm build:contracts` builds `contracts/stellar/vault-policy`. New Veltrin code,
 * not audited. `scripts/deploy-policy.ts` deployed it as VAULT_POLICY.
 */
export const VAULT_POLICY_WASM = "674f0e4400327d736f78fd64b628abc56a433f80bfa4f175b6d411e97aad781c";
export const VAULT_POLICY = "CDG6ENVTAUQPJLERJMSI7SG3KGLVPLX23PBK2W42KFTGVYT6AFWEOH36";

/**
 * The smart account code smart-account-kit 0.11.1 deploys: OpenZeppelin's stellar-accounts v0.8.0,
 * the account `scripts/gates/passkey-owner.ts` proved owning a vault with a passkey.
 */
export const SMART_ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";

/** The verifiers smart-account-kit's testnet signers check through, from its demo configuration and deployment manifest. */
export const WEBAUTHN_VERIFIER = "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";
export const ED25519_VERIFIER = "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4";
