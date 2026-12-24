export const STELLAR = {
  rpcUrl: "https://soroban-testnet.stellar.org",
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

/** Deployed by the official Blend v2 factory and lending Circle's testnet USDC. */
export const BLEND_POOL = "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW";

export const BASE_SEPOLIA = {
  rpcUrl: "https://sepolia.base.org",
  domain: 6,
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  messenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
  transmitter: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
} as const;

export const IRIS_URL = "https://iris-api-sandbox.circle.com";

/**
 * The code every new Veltrin vault and collection runs, as `pnpm build:contracts` builds it with
 * Stellar CLI 30.0.1. `scripts/deploy.ts` refuses to deploy if the build gives other hashes.
 */
export const VAULT_WASM = "d5286a90cc605fb082c4143f29660c2c6743d66f1c55bccf2f6a4db015bc6821";
export const COLLECTION_WASM = "dba4f5e1cbac9d4dd36f06abafd29f4cc485f6e078ae2dc004aa90b74afb8ad6";

/** The first vault code, built from commit eef167d, which the first demo vault still runs. It has no sale. */
export const FIRST_VAULT_WASM = "784bc0baf173d686b4b70028eeefa3bef76c9ad19b0bf48e158f058db6406975";
export const FIRST_COLLECTION_WASM = "cc935379abd51cfb9cbd29419527d5833242b7b96a7be72f7aa2144abcc27265";
