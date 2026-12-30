import { Address, xdr } from "@stellar/stellar-sdk";
import type { Pool, Positions, Reserve } from "@veltrin/domain/blend";
import { arg, read, server } from "./stellar.ts";

export interface OraclePrice {
  asset: string;
  price: bigint;
  /** Unix seconds. */
  timestamp: number;
}

export interface PoolReading {
  pool: Pool;
  oracle: string;
  /** Null for an asset the oracle has no price for. */
  prices: Record<string, OraclePrice | null>;
  /** Close time of the ledger the reading came from, Unix seconds. */
  ledgerTime: number;
}

interface RawReserve {
  asset: string;
  config: Reserve["config"];
  data: Reserve["data"];
}

/** SEP-40 names a Stellar asset as `Stellar(address)`. */
export const stellarAsset = (contract: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), arg.address(contract)]);

/** Reads the pool's configuration, every reserve and the oracle's price for each, from one reader account. */
export async function readPool(reader: string, poolId: string): Promise<PoolReading> {
  const pool = <T>(method: string, args: xdr.ScVal[] = []) => read<T>(reader, { contract: poolId, method, args });
  const [config, assets, ledger] = await Promise.all([
    pool<{ oracle: string; status: number; min_collateral: bigint }>("get_config"),
    pool<string[]>("get_reserve_list"),
    server.getLatestLedger(),
  ]);
  const oracle = <T>(method: string, args: xdr.ScVal[] = []) => read<T>(reader, { contract: config.oracle, method, args });
  const [reserves, priceDecimals, quotes] = await Promise.all([
    Promise.all(assets.map((asset) => pool<RawReserve>("get_reserve", [arg.address(asset)]))),
    oracle<number>("decimals"),
    Promise.all(assets.map((asset) => oracle<{ price: bigint; timestamp: bigint } | undefined>("lastprice", [stellarAsset(asset)]))),
  ]);

  const prices: PoolReading["prices"] = {};
  assets.forEach((asset, index) => {
    const quote = quotes[index];
    prices[asset] = quote ? { asset, price: quote.price, timestamp: Number(quote.timestamp) } : null;
  });
  return {
    pool: {
      status: config.status,
      minCollateral: config.min_collateral,
      reserves: reserves.map(({ asset, config: reserveConfig, data }) => ({ asset, config: reserveConfig, data })),
      prices: Object.fromEntries(Object.values(prices).flatMap((quote) => (quote ? [[quote.asset, quote.price]] : []))),
      priceDecimals,
    },
    oracle: config.oracle,
    prices,
    ledgerTime: Number(ledger.closeTime ?? Math.floor(Date.now() / 1000)),
  };
}

export async function readPositions(reader: string, poolId: string, holder: string): Promise<Positions> {
  const { collateral, liabilities } = await read<Positions>(reader, {
    contract: poolId,
    method: "get_positions",
    args: [new Address(holder).toScVal()],
  });
  return { collateral, liabilities };
}

const USER_LIQUIDATION = 0;

/** Where a Blend pool keeps the liquidation auction on `holder`, as its contract's `PoolDataKey::Auction` lays it out. */
export function liquidationKey(poolId: string, holder: string): xdr.LedgerKey {
  const auction = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("auct_type"), val: xdr.ScVal.scvU32(USER_LIQUIDATION) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("user"), val: arg.address(holder) }),
  ]);
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(poolId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Auction"), auction]),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
}

/**
 * Whether a liquidation auction is open on `holder`. While one is, the pool refuses every request the
 * holder submits. It reads the pool's storage, since the pool's `get_auction` fails when there's none.
 */
export async function isBeingLiquidated(poolId: string, holder: string): Promise<boolean> {
  const { entries, latestLedger } = await server.getLedgerEntries(liquidationKey(poolId, holder));
  return entries.some(({ liveUntilLedgerSeq }) => liveUntilLedgerSeq === undefined || liveUntilLedgerSeq >= latestLedger);
}
