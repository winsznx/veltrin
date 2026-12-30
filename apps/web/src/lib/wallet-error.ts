/** A wallet's refusal, worded for the person who just closed it. */
export class WalletError extends Error {}

export function explain(error: unknown): WalletError {
  const message = typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error);
  if (/reject|declin|denied|cancel|closed|user/i.test(message)) return new WalletError("You closed the wallet without signing. Nothing was sent.");
  if (/not.*(installed|available)|no wallet/i.test(message)) return new WalletError("That wallet isn't available in this browser. Install it or pick another.");
  return new WalletError(`The wallet said: ${message}`);
}
