import type { Pool, Positions } from "../src/blend.ts";

export const XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const USDC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const RATES = { util: 9_000_000, max_util: 9_800_000, r_base: 50_000, r_one: 500_000, r_two: 1_000_000, r_three: 10_000_000 };
const FACTORS = { c_factor: 9_800_000, l_factor: 9_800_000, decimals: 7, enabled: true };

/** The testnet pool and vault as read on 24 Dec 2026. */
export const POOL: Pool = {
  status: 0,
  minCollateral: 0n,
  priceDecimals: 7,
  prices: { [XLM]: 1_152_490n, [USDC]: 10_000_000n },
  reserves: [
    {
      asset: XLM,
      config: { index: 0, ...FACTORS, ...RATES },
      data: { d_rate: 1_002_097_695_047n, b_rate: 1_000_420_054_133n, ir_mod: 10_000_000n, b_supply: 702_957_070_680n, d_supply: 153_542_100_232n, last_time: 1_798_072_893n },
    },
    {
      asset: USDC,
      config: { index: 1, ...FACTORS, ...RATES },
      data: { d_rate: 1_002_975_666_848n, b_rate: 1_001_119_135_423n, ir_mod: 10_000_000n, b_supply: 10_343_135_494_651n, d_supply: 691_378_251_238n, last_time: 1_798_072_898n },
    },
  ],
};
export const POSITIONS: Positions = { collateral: { "0": 19_991_640_083n }, liabilities: { "1": 2_495_208n } };
