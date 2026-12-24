import { createHash } from "node:crypto";
import { Address, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";

/**
 * The address a contract gets when `deployer` creates it with `salt`. A deployment can't land
 * anywhere else, so a vault or a collection can be found from its owner without a registry.
 */
export function contractAddress(deployer: string, salt: Uint8Array): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(STELLAR.passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt: Buffer.from(salt) }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/** Every owner deploys their vault under the same salt, so each account has exactly one vault address. */
export const VAULT_SALT: Uint8Array = createHash("sha256").update("veltrin vault 1").digest();

export const vaultOf = (owner: string): string => contractAddress(owner, VAULT_SALT);

/** The 32 bytes a vault deploys an invoice's collection under. */
export const invoiceKey = (invoiceId: string): Uint8Array => createHash("sha256").update(`veltrin invoice ${invoiceId}`).digest();

export const collectionOf = (vault: string, invoice: Uint8Array): string => contractAddress(vault, invoice);
