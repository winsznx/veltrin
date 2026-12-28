/**
 * Signing for an OpenZeppelin smart account (stellar-accounts v0.8.0) with an Ed25519 key through an
 * Ed25519 verifier contract: the `Signer` value the account knows the key by, and an auth entry
 * signed under one of the account's context rules, with the digest smart-account-kit computes.
 */
import { Address, xdr, type Keypair } from "@stellar/stellar-sdk";
import { computeEntryAuthDigest } from "smart-account-kit";
import { STELLAR } from "./network.ts";

/** An Ed25519 key that signs for a smart account through an Ed25519 verifier contract. */
export interface Ed25519Signer {
  verifier: string;
  key: Keypair;
}

/** The account's `Signer::External(verifier, public key)` for `signer`. */
export function signerArg({ verifier, key }: Ed25519Signer): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(verifier).toScVal(), xdr.ScVal.scvBytes(key.rawPublicKey())]);
}

export function addressCredentials(entry: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials {
  const { credentials } = entry;
  if (credentials.type === "sorobanCredentialsAddress") return credentials.address;
  if (credentials.type === "sorobanCredentialsAddressV2") return credentials.addressV2;
  throw new Error(`a ${credentials.type} auth entry has no address to sign for`);
}

/** The address an auth entry asks to authorize, or null for the transaction's source account. */
export function entryAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const { credentials } = entry;
  if (credentials.type !== "sorobanCredentialsAddress" && credentials.type !== "sorobanCredentialsAddressV2") return null;
  return Address.fromScAddress(addressCredentials(entry).address).toString();
}

/**
 * The rule id for each auth context an entry carries. The account checks every invocation in the
 * entry's tree as its own context, such as a vault's `deposit` and the transfer out of the account
 * inside it, and wants one rule id for each, in the tree's order.
 */
export function ruleIdsFor(invocation: xdr.SorobanAuthorizedInvocation, ruleId: number): number[] {
  return [ruleId, ...invocation.subInvocations.flatMap((inner) => ruleIdsFor(inner, ruleId))];
}

/**
 * The smart account's auth entry from a simulation, signed by `signer` alone under the account's rule
 * `ruleId` for every context it carries, and valid until ledger `expiration`. stellar-accounts v0.8.0
 * checks the `preimage-v1` digest, which smart-account-kit computes, and reads the signature as the
 * account's `AuthPayload`.
 */
export function signAccountEntry(entry: xdr.SorobanAuthorizationEntry, signer: Ed25519Signer, ruleId: number, expiration: number): xdr.SorobanAuthorizationEntry {
  const { address, nonce } = addressCredentials(entry);
  const ruleIds = ruleIdsFor(entry.rootInvocation, ruleId);
  const { authDigest } = computeEntryAuthDigest(STELLAR.passphrase, entry.toXdr("base64"), expiration, ruleIds, "preimage-v1");
  const payload = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: xdr.ScVal.scvVec(ruleIds.map((id) => xdr.ScVal.scvU32(id))) }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signers"),
      val: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: signerArg(signer), val: xdr.ScVal.scvBytes(signer.key.sign(Buffer.from(authDigest))) })]),
    }),
  ]);
  const signed = new xdr.SorobanAddressCredentials({ address, nonce, signatureExpirationLedger: expiration, signature: payload });
  const credentials =
    entry.credentials.type === "sorobanCredentialsAddressV2"
      ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(signed)
      : xdr.SorobanCredentials.sorobanCredentialsAddress(signed);
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: entry.rootInvocation });
}

