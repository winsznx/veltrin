import type { Market } from "@veltrin/domain/swap";
import { SOROSWAP, STELLAR } from "./network.ts";
import { read } from "./stellar.ts";

/** The XLM and Circle USDC pair's reserves, oriented to sell XLM for USDC. */
export async function xlmUsdcMarket(reader: string): Promise<Market> {
  const pair = (method: string) => read<unknown>(reader, { contract: SOROSWAP.xlmUsdcPair, method });
  const [token0, reserves] = await Promise.all([pair("token_0"), pair("get_reserves")]);
  const [reserve0, reserve1] = reserves as [bigint, bigint];
  return token0 === STELLAR.xlm ? { reserveIn: reserve0, reserveOut: reserve1 } : { reserveIn: reserve1, reserveOut: reserve0 };
}
