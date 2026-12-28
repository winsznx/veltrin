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
export const DEMO_VAULT = "CDAXBRMAOBEREJSJUOASSXHKBHQAB25246Z4L4ID6IZHNVQ45IWEXCO6";

/** Deployed by the official Blend v2 factory and lending Circle's testnet USDC. */
export const BLEND_POOL = "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW";

/** Kept for the gate scripts, which predate the registry. */
export const BASE_SEPOLIA = EVM_CHAINS["base-sepolia"];

export const IRIS_URL = "https://iris-api-sandbox.circle.com";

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
 * The smart account code smart-account-kit 0.11.1 deploys: OpenZeppelin's stellar-accounts v0.8.0,
 * the account `scripts/gates/passkey-owner.ts` proved owning a vault with a passkey.
 */
export const SMART_ACCOUNT_WASM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
