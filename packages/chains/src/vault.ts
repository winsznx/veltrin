import { Address, Keypair, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";
import { arg, bytesOfHex, type Call } from "./call.ts";
import { read } from "./stellar.ts";

const STELLAR_UNITS_PER_CCTP_UNIT = 10n;

export interface Payout {
  amount: bigint;
  maxFee: bigint;
  /** The destination's CCTP domain. */
  domain: number;
  recipient: `0x${string}`;
  forward: boolean;
}

export interface SaleTerms {
  asset: string;
  amount: bigint;
  minimum: bigint;
}

export interface PoolPosition {
  collateralShares: bigint;
  debtShares: bigint;
}

/** Left-pads an EVM address to the 32 bytes CCTP carries. */
export function evmRecipient(address: `0x${string}`): Uint8Array {
  return bytesOfHex(address.slice(2).padStart(64, "0"));
}

export function saleArg({ asset, amount, minimum }: SaleTerms): xdr.ScVal {
  return arg.struct({ asset: arg.address(asset), amount: arg.i128(amount), min_out: arg.i128(minimum) });
}

export function payoutArg({ amount, maxFee, domain, recipient, forward }: Payout): xdr.ScVal {
  return arg.struct({
    amount: arg.i128(amount),
    max_fee: arg.i128(maxFee),
    domain: arg.u32(domain),
    recipient: arg.bytes(evmRecipient(recipient)),
    forward: arg.bool(forward),
  });
}

/** The vault call a payment plan becomes. Amounts in Stellar units. */
export interface VaultCall {
  method: "pay_out" | "borrow_and_pay_out" | "sell_and_pay_out";
  borrow: bigint;
  sale: SaleTerms | null;
  payout: Omit<Payout, "forward">;
}

/** A payment's call on the vault, with Circle's forwarding on so the recipient needs no gas. */
export function paymentCall(vault: string, { method, borrow, sale, payout }: VaultCall): Call {
  const payoutValue = payoutArg({ ...payout, forward: true });
  if (method === "pay_out") return { contract: vault, method, args: [payoutValue] };
  if (method === "borrow_and_pay_out") return { contract: vault, method, args: [arg.i128(borrow), payoutValue] };
  if (!sale) throw new Error("a sell_and_pay_out call needs the sale it makes");
  return { contract: vault, method, args: [saleArg(sale), arg.i128(borrow), payoutValue] };
}

export const toCctpUnits = (stellarUnits: bigint) => stellarUnits / STELLAR_UNITS_PER_CCTP_UNIT;
export const toStellarUnits = (cctpUnits: bigint) => cctpUnits * STELLAR_UNITS_PER_CCTP_UNIT;

export const balanceOf = (reader: Keypair, asset: string, holder: string) =>
  read<bigint>(reader.publicKey(), { contract: asset, method: "balance", args: [arg.address(holder)] });

export const vaultRead = <T>(reader: Keypair, vault: string, method: string, args: xdr.ScVal[] = []) =>
  read<T>(reader.publicKey(), { contract: vault, method, args });

/** The Blend pool a vault was deployed on, which its config fixes for good. */
export async function vaultPool(reader: Keypair, vault: string): Promise<string> {
  return (await vaultRead<{ pool: string }>(reader, vault, "config")).pool;
}

/** Reads `blendPool`'s own record for `holder`, independent of anything the vault reports. */
export async function poolPosition(reader: Keypair, blendPool: string, holder: string): Promise<PoolPosition> {
  const source = reader.publicKey();
  const pool = (call: Omit<Call, "contract">) => ({ contract: blendPool, ...call });
  const positions = await read<{ collateral: Record<string, bigint>; liabilities: Record<string, bigint> }>(
    source,
    pool({ method: "get_positions", args: [new Address(holder).toScVal()] }),
  );
  const index = async (asset: string) => {
    const reserve = await read<{ config: { index: number } }>(
      source,
      pool({ method: "get_reserve", args: [arg.address(asset)] }),
    );
    return String(reserve.config.index);
  };
  return {
    collateralShares: positions.collateral[await index(STELLAR.xlm)] ?? 0n,
    debtShares: positions.liabilities[await index(STELLAR.usdc)] ?? 0n,
  };
}
