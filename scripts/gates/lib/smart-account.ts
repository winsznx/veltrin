import { scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { addressCredentials, entryAddress } from "@veltrin/chains/smart-account";
import { server } from "@veltrin/chains/stellar";
import { assert } from "@veltrin/chains/util";

export { entryAddress, ruleIdsFor, signAccountEntry, signerArg, type Ed25519Signer } from "@veltrin/chains/smart-account";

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
