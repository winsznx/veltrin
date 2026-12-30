import type { Passkey } from "./passkey-sign.ts";
import type { Wallet } from "./wallet.ts";

export type OwnerWallet = Pick<Wallet, "id" | "name" | "icon">;

export type Stored = { kind: "demo" } | { kind: "owner"; account: string; wallet: OwnerWallet; passkey?: Passkey };

const KEY = "veltrin.session";

/** Who was signed in here last, or null when nobody was or the browser won't say. */
export function load(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

export function save(value: Stored | null): void {
  try {
    if (value) localStorage.setItem(KEY, JSON.stringify(value));
    else localStorage.removeItem(KEY);
  } catch (error) {
    console.warn("session not saved", error);
  }
}
