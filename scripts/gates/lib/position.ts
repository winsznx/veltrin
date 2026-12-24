import type { Keypair } from "@stellar/stellar-sdk";
import { readPool, readPositions } from "@veltrin/chains/blend";
import { BLEND_POOL, STELLAR } from "@veltrin/chains/network";
import { vaultRead } from "@veltrin/chains/vault";
import { accrueAll, debtIn, health, maxBorrow } from "@veltrin/domain/blend";

/** The health floor the API uses when the owner sets none. */
const DEFAULT_FLOOR = 12_500_000n;

/** The vault's money as the pool and the vault see it now, in Stellar units. */
export async function position(owner: Keypair, vault: string) {
  const reader = owner.publicKey();
  const [reading, positions, cash, reserve] = await Promise.all([
    readPool(reader, BLEND_POOL),
    readPositions(reader, BLEND_POOL, vault),
    vaultRead<bigint>(owner, vault, "cash"),
    vaultRead<bigint>(owner, vault, "reserve"),
  ]);
  const pool = accrueAll(reading.pool, BigInt(reading.ledgerTime));
  return {
    cash,
    reserve,
    debt: debtIn(pool, positions, STELLAR.usdc),
    health: health(pool, positions).factor,
    credit: maxBorrow(pool, positions, STELLAR.usdc, DEFAULT_FLOOR),
    collateral: positions.collateral,
  };
}
