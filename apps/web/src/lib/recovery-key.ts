/**
 * The recovery key an owner saves when they make a passkey account, and how /recover reads it back.
 * The saved text names the account too, so a lost phone leaves the owner one thing to keep.
 */
import { StrKey } from "@stellar/stellar-sdk";

export interface RecoveryKey {
  account: string;
  secret: string;
}

/** The text an owner saves: the account and its recovery key, with what the key can do. */
export function recoveryText({ account, secret }: RecoveryKey): string {
  return [
    "Veltrin recovery key",
    `Account: ${account}`,
    `Recovery key: ${secret}`,
    "",
    "Anyone with this key can change who signs for the account. Keep it offline and private.",
    "To use it, open https://veltrin.xyz/recover on the new device.",
    "",
  ].join("\n");
}

const CONTRACT = /\bC[A-Z2-7]{55}\b/g;
const SECRET = /\bS[A-Z2-7]{55}\b/g;

/** The account and key in text an owner pastes, or the reason they can't be read from it. */
export function readRecoveryText(text: string): RecoveryKey | string {
  const accounts = [...new Set(text.match(CONTRACT) ?? [])].filter((address) => StrKey.isValidContract(address));
  const secrets = [...new Set(text.match(SECRET) ?? [])].filter((secret) => StrKey.isValidEd25519SecretSeed(secret));
  if (accounts.length === 0) return "Paste the whole saved text. It has your account's address, which starts with C.";
  if (secrets.length === 0) return "Paste the whole saved text. It has your recovery key, which starts with S.";
  if (accounts.length > 1 || secrets.length > 1) return "That text has more than one account or key. Paste just the one you saved.";
  return { account: accounts[0]!, secret: secrets[0]! };
}
