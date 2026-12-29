/**
 * A contract call and the argument encoders every builder shares. Nothing here reads the network or
 * needs Node, so the page can build the same call the API builds and hold what it signs against it.
 */
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";

export interface Call {
  contract: string;
  method: string;
  args?: xdr.ScVal[];
}

export const arg = {
  address: (value: string) => nativeToScVal(value, { type: "address" }),
  i128: (value: bigint) => nativeToScVal(value, { type: "i128" }),
  u32: (value: number) => nativeToScVal(value, { type: "u32" }),
  bytes: (value: Uint8Array) => xdr.ScVal.scvBytes(value),
  bool: (value: boolean) => xdr.ScVal.scvBool(value),
  /** Contract structs are maps whose symbol keys are in sorted order. */
  struct: (fields: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key]! })),
    ),
};

/** The bytes a hex string spells, two digits a byte. */
export function bytesOfHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error(`${hex} isn't hex`);
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

export const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
