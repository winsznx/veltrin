import { Address, Operation, type xdr } from "@stellar/stellar-sdk";
import { VAULT_SALT } from "./addresses.ts";
import { BLEND_POOL, COLLECTION_WASM, SOROSWAP, STELLAR, VAULT_WASM } from "./network.ts";
import { arg, type Call } from "./stellar.ts";

/** Everything an owner can ask their vault to do. Amounts are in the asset's smallest unit. */
export type OwnerAction =
  | { kind: "deposit"; asset: string; amount: bigint }
  | { kind: "withdraw"; asset: string; amount: bigint }
  | { kind: "add_cash"; amount: bigint }
  | { kind: "withdraw_cash"; amount: bigint }
  | { kind: "repay"; amount: bigint }
  | { kind: "release_reserve"; amount: bigint }
  | { kind: "set_rule"; repayBps: number; reserveBps: number; maxRepay: bigint }
  | { kind: "set_paused"; paused: boolean }
  | { kind: "open_collection"; invoice: Uint8Array };

/** The one contract call an action becomes, signed by the owner as the transaction's source. */
export function ownerCall(owner: string, vault: string, action: OwnerAction): Call {
  const call = (method: string, ...args: xdr.ScVal[]): Call => ({ contract: vault, method, args });
  switch (action.kind) {
    case "deposit":
    case "withdraw":
      return call(action.kind, arg.address(action.asset), arg.i128(action.amount));
    case "add_cash":
      // Cash is whatever USDC the vault holds beyond its reserve, so a plain transfer adds to it.
      return { contract: STELLAR.usdc, method: "transfer", args: [arg.address(owner), arg.address(vault), arg.i128(action.amount)] };
    case "withdraw_cash":
    case "repay":
    case "release_reserve":
      return call(action.kind, arg.i128(action.amount));
    case "set_rule":
      return call(
        "set_rule",
        arg.struct({ repay_bps: arg.u32(action.repayBps), reserve_bps: arg.u32(action.reserveBps), max_repay: arg.i128(action.maxRepay) }),
      );
    case "set_paused":
      return call("set_paused", arg.bool(action.paused));
    case "open_collection":
      return call("open_collection", arg.bytes(action.invoice));
  }
}

export function vaultConfigArg(owner: string): xdr.ScVal {
  return arg.struct({
    owner: arg.address(owner),
    pool: arg.address(BLEND_POOL),
    usdc: arg.address(STELLAR.usdc),
    messenger: arg.address(STELLAR.messenger),
    router: arg.address(SOROSWAP.router),
    collection_wasm: arg.bytes(Buffer.from(COLLECTION_WASM, "hex")),
  });
}

/** Deploys the owner's vault from the uploaded code, at the one address their account maps to. */
export function deployVaultOperation(owner: string): xdr.Operation {
  return Operation.createCustomContract({
    address: new Address(owner),
    wasmHash: Buffer.from(VAULT_WASM, "hex"),
    salt: Buffer.from(VAULT_SALT),
    constructorArgs: [vaultConfigArg(owner)],
  });
}
