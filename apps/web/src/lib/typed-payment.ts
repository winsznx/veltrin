/**
 * What the owner typed into the pay form, kept in this tab beside the quote it became. The review loads
 * the quote from the API, so a passkey signs only once the quote's payment is the one typed here.
 */
export interface TypedPayment {
  recipient: string;
  /** What the recipient gets, in USDC. */
  amount: string;
  /** The chain key, such as base-sepolia. */
  destination: string;
}

type Store = Pick<Storage, "getItem" | "setItem">;

const keyOf = (quote: string): string => `veltrin.typed.${quote}`;

export function rememberTyped(quote: string, typed: TypedPayment, store: Store = sessionStorage): void {
  try {
    store.setItem(keyOf(quote), JSON.stringify(typed));
  } catch (error) {
    console.warn("what was typed wasn't kept, so a passkey will ask for it again", error);
  }
}

/** What was typed for this quote in this tab, or null if the quote was made somewhere else. */
export function typedFor(quote: string, store: Store = sessionStorage): TypedPayment | null {
  try {
    const kept: unknown = JSON.parse(store.getItem(keyOf(quote)) ?? "null");
    if (typeof kept !== "object" || kept === null || !("recipient" in kept) || !("amount" in kept) || !("destination" in kept)) return null;
    const { recipient, amount, destination } = kept;
    return typeof recipient === "string" && typeof amount === "string" && typeof destination === "string" ? { recipient, amount, destination } : null;
  } catch {
    return null;
  }
}
