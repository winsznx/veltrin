export const STELLAR = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  domain: 27,
  xlm: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdc: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  messenger: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
  forwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
} as const;

/** Deployed by the official Blend v2 factory and lending Circle's testnet USDC. */
export const BLEND_POOL = "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW";

export const BASE_SEPOLIA = {
  rpcUrl: "https://sepolia.base.org",
  domain: 6,
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  messenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
} as const;

export const IRIS_URL = "https://iris-api-sandbox.circle.com";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
