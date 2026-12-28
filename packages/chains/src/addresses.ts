import { createHash } from "node:crypto";
import { Address, StrKey, hash, xdr } from "@stellar/stellar-sdk";
import { STELLAR } from "./network.ts";

/**
 * The address a contract gets when `deployer` creates it with `salt`. A deployment can't land
 * anywhere else, so a vault or a collection can be found from its owner without a registry.
 */
export function contractAddress(deployer: string, salt: Uint8Array, passphrase: string = STELLAR.passphrase): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(passphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt: Buffer.from(salt) }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

const vaultSalt = (generation: number): Uint8Array => createHash("sha256").update(`veltrin vault ${generation}`).digest();

/**
 * Every owner deploys their vault under the same salt, so each account has exactly one vault
 * address. The salt changes with each vault code an owner may already hold a vault of, so they can
 * still open one that runs the current code: "2" brought the sale, "3" the sale that works on chain,
 * "4" measured sweeps and an event for every change, "5" Veltrin's own deployment of Blend v2.1, "6"
 * the pool from Blend's official v2.1 factory, since a vault's pool is fixed when it's deployed.
 */
export const VAULT_SALT: Uint8Array = vaultSalt(6);

/**
 * The salts new vaults were deployed under before, newest first: "5" ran c8738cdd on Veltrin's
 * self-deployed Blend v2.1 pool CDTNXULE, "4" c8738cdd on the Blend v2 pool CAPBMXIQ, "3" 15cc1aa8,
 * "2" d5286a90, "1" 784bc0ba.
 */
export const OLDER_VAULT_SALTS: readonly Uint8Array[] = [vaultSalt(5), vaultSalt(4), vaultSalt(3), vaultSalt(2), vaultSalt(1)];

export const vaultOf = (owner: string): string => contractAddress(owner, VAULT_SALT);

/** Every address an owner's vault can have, the current salt's first. */
export const vaultsOf = (owner: string): string[] => [VAULT_SALT, ...OLDER_VAULT_SALTS].map((salt) => contractAddress(owner, salt));

/**
 * The salt the project's owner account deployed the vault policy under. One policy contract serves
 * every smart account: each keeps its own schedules in it, keyed by the account and its rule.
 */
export const VAULT_POLICY_SALT: Uint8Array = createHash("sha256").update("veltrin vault policy 1").digest();

/** The 32 bytes a vault deploys an invoice's collection under. */
export const invoiceKey = (invoiceId: string): Uint8Array => createHash("sha256").update(`veltrin invoice ${invoiceId}`).digest();

export const collectionOf = (vault: string, invoice: Uint8Array): string => contractAddress(vault, invoice);
