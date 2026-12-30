/**
 * What Veltrin's Blend v2.1 pools are to be, worked out without the network, so `scripts/blend-v21.ts`,
 * `scripts/blend-official.ts` and the tests agree on every figure.
 *
 * Every contract runs Blend's code, at hashes checked against Blend's own v2.1 deployment. The pool's
 * settings are copied from Blend's own Testnet v2.1 pool, CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q,
 * read with `get_config` and `get_reserve` on 28 Dec 2026, except where a comment says why not.
 */
import { createHash } from "node:crypto";
import { Asset, StrKey, xdr } from "@stellar/stellar-sdk";
import { keccak256 } from "viem";
import { contractAddress } from "@veltrin/chains/addresses";
import { STELLAR } from "@veltrin/chains/network";
import { arg } from "@veltrin/chains/stellar";

/** blend-utils at the commit whose bundled wasm hashes to Blend's own v2.1 deployment. */
export const BLEND_UTILS_COMMIT = "b05242df30b6b6caf9d317646f754541824a5a8b";

/**
 * Blend's own v2.1 contracts and the code they run, the same on testnet and mainnet, read on 28 Dec 2026.
 * The emitter is Blend's v1 emitter: blend-contracts-v2's emitter/README.md says v2 uses it.
 */
export const BLEND_CODE = {
  factory: { hash: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9", source: "blend-contracts-v2 v2.0.0 (c19abee)", testnet: "CBZXXYZKUENGUY3BZMA57Z4IZSV2DFT32NDXIHCGCG76677HPWSJ73PS", mainnet: "CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL", utils: "wasm_v2/pool_factory.wasm" },
  backstop: { hash: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2", source: "blend-contracts-v2 v2.0.0 (c19abee)", testnet: "CBGSFY6NR5TSCQJH5EGVMCFTHLZBCAO7YPIW426WSD46V3TESPA3U6DI", mainnet: "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ", utils: "wasm_v2/backstop.wasm" },
  pool: { hash: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e", source: "blend-contracts-v2 v2.0.0 (c19abee)", testnet: "CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q", mainnet: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO", utils: "wasm_v2/pool.wasm" },
  emitter: { hash: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89", source: "blend-contracts v1.0.0 emitter (1c1daba)", testnet: "CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6", mainnet: "CCOQM6S7ICIUWA225O5PSJWUBEMXGFSSW2PQFO6FP4DQEKMS5DASRGRR", utils: "wasm_v1/emitter.wasm" },
  comet: { hash: "d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687", source: "comet-contracts-v1 v1.1.0 (b3a2d82)", testnet: "CBHZQXQFXPSQSG7DP5GKM6WQ6GOLNDKJNDY2OCPU3GDFE27OXUF6JIBV", mainnet: "CASYAKK3SHDN6S2E6IUOBVRXT3KKPVQCVQO4GNBDTVE6XZQQMW4UMIHE", utils: null },
} as const;

/** Blend's own Testnet v2.1 pool, whose settings are copied. */
export const REFERENCE_POOL = "CB3447A446DY3USGWPIDXTNQHF5EX24XDQA2EN6TAZP62JTPBTNOA52Q";
/** Blend's oracle-aggregator over Reflector's external USD feed, recorded in evidence/blend/. */
export const ORACLE = "CC3HDO7LLSKTRECNDTDROK7HY6ODAWUTJZL6WWCMO5PA5SHLTPSOASQB";

/**
 * Veltrin's own test tokens, in the two places Blend's backstop holds BLND and USDC. They're worth
 * nothing, lend nothing and are named so they can't pass for either: the pool lends Circle's USDC and XLM.
 */
export const TEST_TOKENS = {
  stake: { code: "VLTSTAKE", role: "BLND's place: the backstop's emission token and the 80% side of its comet" },
  pair: { code: "VLTPAIR", role: "USDC's place: the 20% side of the backstop's comet" },
} as const;

export const testAsset = (code: string, issuer: string): Asset => new Asset(code, issuer);
export const testTokenAddress = (code: string, issuer: string): string => testAsset(code, issuer).contractId(STELLAR.passphrase);

/** The comet's weights, seven decimals: 80/20, as Blend's backstop token is. */
export const COMET_WEIGHTS = { stake: 8_000_000n, pair: 2_000_000n } as const;

const SCALAR = 10_000_000n;
/** The backstop threshold, in whole tokens: BLND to the fourth times USDC, from pool/src/pool/status.rs. */
export const THRESHOLD = 10n ** 25n;

/** What the pool's share of the backstop's comet holds, in Stellar units. */
export interface BackstopHolding {
  stake: bigint;
  pair: bigint;
}

/** Whether a holding meets Blend's threshold, flooring each balance to whole tokens as status.rs does. */
export function meetsThreshold({ stake, pair }: BackstopHolding): boolean {
  return (stake / SCALAR) ** 4n * (pair / SCALAR) >= THRESHOLD;
}

/**
 * The comet's starting balances: four stake tokens to each pair token, so at 80/20 weights both are
 * priced alike, and the fewest whole tokens for which stake⁴ × pair ≥ 10²⁵ × (1 + margin).
 *
 * With stake = 4 × pair that's 256 × pair⁵ ≥ 10²⁵ × (1 + margin). The comet keeps stake^0.8 × pair^0.2
 * from falling on every swap, and stake⁴ × pair is that to the fifth power, so a swap can't take the
 * pool under the threshold. Only LP leaving the backstop can.
 */
export function startingBalances(marginBps: bigint): BackstopHolding {
  if (marginBps < 0n) throw new Error("the margin can't be negative");
  const needed = (THRESHOLD * (10_000n + marginBps) + 9_999n) / 10_000n;
  const enough = (pair: bigint): boolean => 256n * pair ** 5n >= needed;
  let short = 0n;
  let pair = 100_000n;
  while (!enough(pair)) pair *= 2n;
  while (pair - short > 1n) {
    const middle = (short + pair) / 2n;
    if (enough(middle)) pair = middle;
    else short = middle;
  }
  return { stake: 4n * pair * SCALAR, pair: pair * SCALAR };
}

/** 5% over the threshold, so a pool share that is all of the comet's LP is never floored under it. */
export const STAKE_MARGIN_BPS = 500n;
export const COMET_START: BackstopHolding = startingBalances(STAKE_MARGIN_BPS);

export const POOL_SETTINGS = {
  name: "Veltrin",
  /** 10% of interest to the backstop, as Blend's own v2.1 pool takes. CAPBMXIQ takes 50%. */
  backstopTakeRate: 1_000_000,
  maxPositions: 8,
  minCollateral: 0n,
} as const;

/** A reserve as Blend's pool stores it, seven decimals for every factor and rate. */
export interface ReserveConfig {
  index: number;
  decimals: number;
  c_factor: number;
  l_factor: number;
  util: number;
  max_util: number;
  r_base: number;
  r_one: number;
  r_two: number;
  r_three: number;
  reactivity: number;
  supply_cap: bigint;
  enabled: boolean;
}

const UNCAPPED = 2n ** 127n - 1n;

/**
 * Circle USDC first and XLM second, the indexes the retired v2 pool CAPBMXIQ and the official v2.1 pool CB5IEISP use, where Blend's
 * own v2.1 pool lists XLM at 0 and its test USDC at 3. A reserve's index only orders the pool's list.
 */
export const RESERVES: readonly { asset: string; symbol: string; config: ReserveConfig }[] = [
  {
    asset: STELLAR.usdc,
    symbol: "USDC",
    // Blend's v2.1 pool lends its own test USDC with these settings. This pool lends Circle's with the same.
    config: { index: 0, decimals: 7, c_factor: 9_500_000, l_factor: 9_500_000, util: 7_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 300_000, r_two: 1_000_000, r_three: 10_000_000, reactivity: 20, supply_cap: UNCAPPED, enabled: true },
  },
  {
    asset: STELLAR.xlm,
    symbol: "XLM",
    config: { index: 1, decimals: 7, c_factor: 9_000_000, l_factor: 9_000_000, util: 5_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 300_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 50, supply_cap: UNCAPPED, enabled: true },
  },
];

export const reserveArg = (config: ReserveConfig): xdr.ScVal =>
  arg.struct({
    index: arg.u32(config.index),
    decimals: arg.u32(config.decimals),
    c_factor: arg.u32(config.c_factor),
    l_factor: arg.u32(config.l_factor),
    util: arg.u32(config.util),
    max_util: arg.u32(config.max_util),
    r_base: arg.u32(config.r_base),
    r_one: arg.u32(config.r_one),
    r_two: arg.u32(config.r_two),
    r_three: arg.u32(config.r_three),
    reactivity: arg.u32(config.reactivity),
    supply_cap: arg.i128(config.supply_cap),
    enabled: arg.bool(config.enabled),
  });

/** The salt Veltrin passes the factory. The factory mixes in the admin, so only this admin lands on this address. */
export const POOL_SALT: Uint8Array = createHash("sha256").update("veltrin blend v2.1 pool 1").digest();

/**
 * The address `factory` deploys `admin`'s pool at: keccak256 of the salt then the admin's 56-character
 * address, as pool-factory/src/pool_factory.rs builds it, used as the factory's own deploy salt.
 */
export function poolAddress(factory: string, admin: string, salt: Uint8Array = POOL_SALT): string {
  if (!StrKey.isValidEd25519PublicKey(admin) && !StrKey.isValidContract(admin)) throw new Error(`${admin} isn't a Stellar address`);
  const mixed = keccak256(Buffer.concat([Buffer.from(salt), Buffer.from(admin, "ascii")]), "bytes");
  return contractAddress(factory, mixed);
}
