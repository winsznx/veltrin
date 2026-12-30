import type { Ask } from "../../../../packages/chains/src/asked.ts";
import { api, isForSigners, type ForSigners, type Prepared, type Relayed } from "./api.ts";

export interface Signers {
  sign(transaction: string): Promise<string>;
  signAuth(auth: readonly string[], label: string, asks: readonly Ask[]): Promise<string[]>;
  /** Called once the owner has signed, before anything is sent. */
  onSigned(): void;
}

/** Has the owner sign one built change and sends it: a wallet's transaction through the API, a passkey's auth entries through the fee relay. */
export async function signAndRelay(prepared: Prepared | ForSigners, asks: readonly Ask[], { sign, signAuth, onSigned }: Signers): Promise<Relayed> {
  if (isForSigners(prepared)) {
    const auth = await signAuth(prepared.auth, prepared.label, asks);
    onSigned();
    const { relay } = await import("./passkey.ts");
    return { label: prepared.label, ...(await relay(prepared.func, auth)) };
  }
  const signed = await sign(prepared.transaction);
  onSigned();
  return api.post<Relayed>("/transactions", { transaction: signed });
}
