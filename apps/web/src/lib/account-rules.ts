import type { AccountRule } from "./api.ts";
import { short } from "./format.ts";

/** What a rule on the account covers, in words. */
export const coverOf = (rule: AccountRule, account: string, vault: string): string => {
  if (rule.context.kind === "default") return "Anything the account does";
  if (rule.context.kind === "other") return "Something this app doesn't read";
  if (rule.context.contract === account) return "Changes to the account itself";
  if (rule.context.contract === vault) return "Calls to your vault";
  return `Calls to ${short(rule.context.contract)}`;
};

/** Who signs under a rule, in words. */
export const signersOf = (rule: AccountRule): string => {
  const passkeys = rule.signers.filter((signer) => signer.kind === "passkey").length;
  const keys = rule.signers.flatMap((signer) => (signer.kind === "ed25519" ? [`key ${short(signer.publicKey)}`] : []));
  const parts = passkeys === 0 ? keys : [passkeys === 1 ? "1 passkey" : `${passkeys} passkeys`, ...keys];
  return parts.length > 0 ? parts.join(", ") : "Another signer";
};

/** The passkeys that sign for everything under a rule, by credential id. */
export const passkeysOf = ({ context, signers }: AccountRule): string[] => (context.kind === "default" ? signers.flatMap((signer) => (signer.kind === "passkey" ? [signer.credentialId] : [])) : []);
