import { Address, scValToNative, TransactionBuilder, xdr, type Keypair } from "@stellar/stellar-sdk";
import { computeEntryAuthDigest } from "smart-account-kit";
import { STELLAR } from "@veltrin/chains/network";
import { server } from "@veltrin/chains/stellar";
import { assert } from "@veltrin/chains/util";

/** An Ed25519 key that signs for a smart account through an Ed25519 verifier contract. */
export interface Ed25519Signer {
  verifier: string;
  key: Keypair;
}

/** The account's `Signer::External(verifier, public key)` for `signer`. */
export function signerArg({ verifier, key }: Ed25519Signer): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(verifier).toScVal(), xdr.ScVal.scvBytes(key.rawPublicKey())]);
}

function addressCredentials(entry: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials {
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

export interface AuthSigner {
  kind: string;
  verifier: string;
  key: string;
}

/**
 * Each signer in the smart account's auth payload of a confirmed transaction: the kind, the verifier
 * contract and the key in hex. The payload's signer map is keyed by a vector, which `scValToNative`
 * would turn into a mangled string, so the map is walked entry by entry.
 */
export async function authSigners(hash: string, account: string): Promise<AuthSigner[]> {
  const found = await server._getTransaction(hash);
  assert(found.status === "SUCCESS" && found.envelopeXdr !== undefined, `${hash} isn't a successful transaction`);
  const transaction = TransactionBuilder.fromXDR(found.envelopeXdr, STELLAR.passphrase);
  assert("operations" in transaction, `${hash} is a fee bump`);
  const operation = transaction.operations[0];
  assert(operation?.type === "invokeHostFunction", `${hash} isn't a contract call`);
  const signers: AuthSigner[] = [];
  for (const entry of operation.auth ?? []) {
    if (entryAddress(entry) !== account) continue;
    const { signature } = addressCredentials(entry);
    assert(signature.type === "scvMap", `the account's credential in ${hash} isn't an auth payload`);
    const named = (signature.map ?? []).find(({ key }) => scValToNative(key) === "signers");
    assert(named?.val.type === "scvMap", `the account's auth payload in ${hash} names no signers`);
    for (const { key } of named.val.map ?? []) {
      const [kind, verifier, bytes] = scValToNative(key) as [string, string, Uint8Array];
      signers.push({ kind, verifier, key: Buffer.from(bytes).toString("hex") });
    }
  }
  return signers;
}
