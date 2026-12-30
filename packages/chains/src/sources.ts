import { CIRCLE_PAYMASTER, ED25519_VERIFIER, IRIS_URL, PIMLICO_URL, SMART_ACCOUNT_WASM, SOROSWAP, STELLAR, WEBAUTHN_VERIFIER } from "./network.ts";
import { EVM_CHAINS } from "./registry.ts";

/** How an address was tied to its official source. */
export type Provenance = "docs table" | "published config" | "contract storage" | "CLI derivation" | "deploy transaction" | "library source";

export interface OfficialSource {
  what: string;
  network: string;
  address: string;
  /** The official page the address came from. */
  url: string;
  how: Provenance;
}

const CIRCLE_USDC = "https://developers.circle.com/stablecoins/usdc-contract-addresses";
const CIRCLE_CCTP_EVM = "https://developers.circle.com/cctp/references/contract-addresses";
const CIRCLE_CCTP_STELLAR = "https://developers.circle.com/cctp/references/stellar-contracts";
const STELLAR_CLI = "https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-id-asset";
const BLEND_CONTRACTS = "https://github.com/blend-capital/blend-utils/blob/3e719416a3c8c3ada8cc1e82ac088953c087205d/testnet.contracts.json";
const BLEND_UI_TESTNET = "https://github.com/blend-capital/blend-ui/blob/a10974f661ad646c701c10203739aca7ee03aa3a/.env.testnet";
const SMART_ACCOUNT_KIT = "https://github.com/stellar/smart-account-kit/blob/378d53d309494d26ae47520f7768430f6a7bf499/docs/deployments-stellar-accounts-0.8-2026-10-25.md";
const VIEM_7702 = "https://github.com/wevm/viem/blob/viem%402.58.16/src/account-abstraction/accounts/implementations/toSimple7702SmartAccount.ts";
const SOROSWAP_CONTRACTS = "https://github.com/soroswap/core/blob/bb90a65556d8eee0dc698ac75de0f280e547fedc/public/testnet.contracts.json";

/** Blend's official testnet v2.1 backstop, `NEXT_PUBLIC_BACKSTOP_V2_1` in the config Blend's own app ships with. */
export const BLEND_V21_BACKSTOP = "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI";
/** The pool factory that backstop stores as its own, which deployed the pool new vaults use. */
export const BLEND_V21_FACTORY = "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS";
/** Blend's v2 factory, retired with v2 after the Comet exploit of 25 Aug 2026. It's read only to tie the retired v2 pool to Blend. */
export const BLEND_FACTORY = "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6";
/** The Blend v2 pool the earlier vaults use, retired: they repay and withdraw there and borrow nothing new. */
export const BLEND_V2_POOL = "CAPBMXIQTICKWFPWFDJWMAKBXBPJZUKLNONQH3MLPLLBKQ643CYN5PRW";
/** That pool's creation, through Blend's factory, by the account that administers it and its oracle. */
export const BLEND_POOL_DEPLOY = "e0c6be314bcb13286c629223e90d8d5f29773ff397ae6db78750112f646535ae";
export const REFLECTOR = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
export const REDSTONE = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";

/** ERC-4337's EntryPoint v0.8, which Circle's paymaster and the gasless operations go through. */
export const ENTRY_POINT = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
/** The EIP-7702 account code viem has the demo payer's and the worker's key delegate to for a gasless operation. */
export const SIMPLE_7702_ACCOUNT = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";
/** Where viem reads a block number from, which the worker needs on Arbitrum. */
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** The hosts the wallet list loads its icons from, as Stellar Wallets Kit names them. */
export const WALLET_ICON_HOSTS = [
  { what: "Wallet icons, most wallets", host: "https://stellar.creit.tech" },
  { what: "Wallet icon, Scopuly", host: "https://scopuly.com" },
  { what: "Wallet icon, OneKey", host: "https://uni.onekey-asset.com" },
] as const;

const stellar = "Stellar testnet";
const allEvm = "All four EVM testnets";

/** Every third-party address Veltrin trusts beside the RPC nodes it reads through, each with the page it came from. `pnpm check:sources` reads each on chain. */
export const OFFICIAL_SOURCES: OfficialSource[] = [
  { what: "USDC issuer", network: stellar, address: STELLAR.usdcIssuer, url: CIRCLE_USDC, how: "docs table" },
  { what: "USDC asset contract", network: stellar, address: STELLAR.usdc, url: STELLAR_CLI, how: "CLI derivation" },
  { what: "XLM asset contract", network: stellar, address: STELLAR.xlm, url: STELLAR_CLI, how: "CLI derivation" },
  { what: "CCTP TokenMessengerMinter", network: stellar, address: STELLAR.messenger, url: CIRCLE_CCTP_STELLAR, how: "docs table" },
  { what: "CCTP MessageTransmitter", network: stellar, address: STELLAR.transmitter, url: CIRCLE_CCTP_STELLAR, how: "docs table" },
  { what: "CCTP CctpForwarder", network: stellar, address: STELLAR.forwarder, url: CIRCLE_CCTP_STELLAR, how: "docs table" },
  { what: "Circle attestation API (sandbox)", network: "CCTP testnets", address: IRIS_URL, url: "https://developers.circle.com/cctp/references/technical-guide", how: "docs table" },
  { what: "Blend v2.1 backstop", network: stellar, address: BLEND_V21_BACKSTOP, url: BLEND_UI_TESTNET, how: "published config" },
  { what: "Blend v2.1 pool factory", network: stellar, address: BLEND_V21_FACTORY, url: `https://stellar.expert/explorer/testnet/contract/${BLEND_V21_BACKSTOP}`, how: "contract storage" },
  { what: "Blend v2 pool factory, retired", network: stellar, address: BLEND_FACTORY, url: BLEND_CONTRACTS, how: "docs table" },
  { what: "Blend v2 pool lending Circle USDC, retired", network: stellar, address: BLEND_V2_POOL, url: `https://stellar.expert/explorer/testnet/tx/${BLEND_POOL_DEPLOY}`, how: "deploy transaction" },
  { what: "Reflector external prices", network: stellar, address: REFLECTOR, url: "https://orchestrator-testnet.reflector.network/config", how: "docs table" },
  {
    what: "RedStone price adapter",
    network: stellar,
    address: REDSTONE,
    url: "https://github.com/redstone-finance/redstone-oracles-monorepo/blob/88bfc0b3a13239c38ec97405a70270dae3ac9961/packages/stellar-connector/stellar/redstone_adapter-id.testnet",
    how: "docs table",
  },
  { what: "Soroswap router", network: stellar, address: SOROSWAP.router, url: SOROSWAP_CONTRACTS, how: "docs table" },
  { what: "Soroswap factory", network: stellar, address: SOROSWAP.factory, url: SOROSWAP_CONTRACTS, how: "docs table" },
  { what: "WebAuthn verifier, passkeys", network: stellar, address: WEBAUTHN_VERIFIER, url: SMART_ACCOUNT_KIT, how: "docs table" },
  { what: "Ed25519 verifier, recovery and scheduler keys", network: stellar, address: ED25519_VERIFIER, url: SMART_ACCOUNT_KIT, how: "docs table" },
  { what: "Smart account code, by wasm hash", network: stellar, address: SMART_ACCOUNT_WASM, url: SMART_ACCOUNT_KIT, how: "docs table" },
  ...Object.values(EVM_CHAINS).flatMap(({ name, usdc, messenger, transmitter }): OfficialSource[] => [
    { what: "USDC", network: name, address: usdc, url: CIRCLE_USDC, how: "docs table" },
    { what: "CCTP TokenMessengerV2", network: name, address: messenger, url: CIRCLE_CCTP_EVM, how: "docs table" },
    { what: "CCTP MessageTransmitterV2", network: name, address: transmitter, url: CIRCLE_CCTP_EVM, how: "docs table" },
  ]),
  { what: "Circle Paymaster v0.8", network: allEvm, address: CIRCLE_PAYMASTER, url: "https://developers.circle.com/paymaster/addresses-and-events", how: "docs table" },
  { what: "ERC-4337 EntryPoint v0.8", network: allEvm, address: ENTRY_POINT, url: "https://github.com/eth-infinitism/account-abstraction/releases/tag/v0.8.0", how: "docs table" },
  { what: "Simple7702Account code", network: allEvm, address: SIMPLE_7702_ACCOUNT, url: VIEM_7702, how: "library source" },
  { what: "Multicall3", network: allEvm, address: MULTICALL3, url: "https://github.com/mds1/multicall3/blob/b667d67ecfa5361a81e8f110234ce242613b0012/README.md", how: "docs table" },
  { what: "Pimlico public bundler", network: allEvm, address: PIMLICO_URL, url: "https://docs.pimlico.io/references/bundler/public-endpoint", how: "docs table" },
  ...WALLET_ICON_HOSTS.map(({ what, host }): OfficialSource => ({ what, network: "Web app", address: host, url: "https://github.com/Creit-Tech/Stellar-Wallets-Kit/tree/v2.8.0/src/sdk/modules", how: "library source" })),
];
