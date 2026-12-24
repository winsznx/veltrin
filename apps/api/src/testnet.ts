import { readPool, readPositions } from "@veltrin/chains/blend";
import { readPrices } from "@veltrin/chains/feeds";
import { forwardFee } from "@veltrin/chains/iris";
import { BASE_SEPOLIA, BLEND_POOL, STELLAR } from "@veltrin/chains/network";
import { arg, buildUnsigned, read, sendSigned, verifySigned } from "@veltrin/chains/stellar";
import { payoutArg } from "@veltrin/chains/vault";
import { FINALITY } from "@veltrin/domain/finality";
import { accrueAll } from "@veltrin/domain/blend";
import { checkPrices } from "@veltrin/domain/prices";
import type { PaymentChain, VaultCall } from "./payments.ts";

/** Reads go through `reader`, any funded account. Nothing here signs. */
export function testnetChain(reader: string): PaymentChain {
  return {
    async readVault(vault) {
      const vaultRead = <T>(method: string) => read<T>(reader, { contract: vault, method });
      const [config, cash, reading, positions, fee] = await Promise.all([
        vaultRead<{ owner: string; pool: string; usdc: string }>("config"),
        vaultRead<bigint>("cash"),
        readPool(reader, BLEND_POOL),
        readPositions(reader, BLEND_POOL, vault),
        forwardFee(STELLAR.domain, BASE_SEPOLIA.domain, FINALITY.standard.threshold),
      ]);
      if (config.pool !== BLEND_POOL || config.usdc !== STELLAR.usdc) throw new Error(`${vault} uses another pool or token`);

      const held = new Set([...Object.keys(positions.collateral), ...Object.keys(positions.liabilities)]);
      const assets = reading.pool.reserves
        .filter(({ asset, config: reserve }) => asset === STELLAR.usdc || held.has(String(reserve.index)))
        .map(({ asset }) => asset);
      const prices = checkPrices(await readPrices(reader, reading, assets), reading.ledgerTime);
      return {
        owner: config.owner,
        situation: {
          pool: accrueAll(reading.pool, BigInt(reading.ledgerTime)),
          positions,
          usdc: STELLAR.usdc,
          cash,
          forwardFee: fee,
          creditBlockers: [],
        },
        prices,
      };
    },

    build(owner, vault, { method, borrow, payout }: VaultCall, validUntil) {
      const payoutValue = payoutArg({ ...payout, forward: true });
      const args = method === "pay_out" ? [payoutValue] : [arg.i128(borrow), payoutValue];
      return buildUnsigned(owner, { contract: vault, method, args }, validUntil);
    },

    verify: verifySigned,
    send: sendSigned,
  };
}
