/**
 * What a passkey account looks like when /start makes it, so the fee relay sponsors only that, and a
 * page signing in can tell that account from one someone else put at the same address. smart-account-kit
 * deploys through a shared deployer whose seed is public, so anyone can deploy at a passkey's derived
 * address with signers of their own. The kit's docs/security-deterministic-deployer.md says to trust an
 * account only once its birth checks out: the deployer, the salt, the code, and the constructor's signers
 * and policies, read from the transaction that created it.
 */
import { Address, hash, Keypair, xdr } from "@stellar/stellar-sdk";
import { contractAddress } from "./addresses.ts";
import { SMART_ACCOUNT_WASM, WEBAUTHN_VERIFIER } from "./network.ts";

/** The deployer smart-account-kit uses by default, derived from the kit's published seed. */
export const KIT_DEPLOYER = Keypair.fromRawEd25519Seed(hash(new TextEncoder().encode("openzeppelin-smart-account-kit"))).publicKey();

/** A WebAuthn signer's key data starts with the uncompressed P-256 public key, then the credential id. */
const P256_PUBLIC_KEY_BYTES = 65;
const UNCOMPRESSED = 0x04;

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index]);

/** The passkey signer a /start constructor holds: `Signer::External(WebAuthn verifier, key data)`, or a problem. */
function birthSigner(signers: xdr.ScVal): Uint8Array | string {
  if (signers.type !== "scvVec") return "its constructor holds no signer list";
  const list = signers.vec ?? [];
  if (list.length !== 1) return `its constructor holds ${list.length} signers, not the one passkey /start puts there`;
  const signer = list[0]!;
  const [tag, verifier, key, ...rest] = signer.type === "scvVec" ? (signer.vec ?? []) : [];
  if (rest.length > 0 || tag?.type !== "scvSymbol" || tag.sym.toString() !== "External") return "its signer isn't an external signer";
  if (verifier?.type !== "scvAddress" || Address.fromScAddress(verifier.address).toString() !== WEBAUTHN_VERIFIER) return "its signer isn't checked by the WebAuthn verifier";
  const keyData = key?.type === "scvBytes" ? key.bytes.toBytes() : null;
  if (!keyData || keyData.length <= P256_PUBLIC_KEY_BYTES || keyData[0] !== UNCOMPRESSED) return "its signer isn't a passkey's public key and credential id";
  return keyData;
}

/** The key data of the one passkey a deployment made the way /start makes it puts on the account, or why it isn't one. */
function birthKeyData(create: xdr.CreateContractArgsV2): Uint8Array | string {
  const { contractIdPreimage: preimage, executable, constructorArgs } = create;
  if (preimage.type !== "contractIdPreimageFromAddress") return "it isn't deployed by an address";
  const { address, salt } = preimage.fromAddress;
  if (Address.fromScAddress(address).toString() !== KIT_DEPLOYER) return "it isn't deployed by smart-account-kit's deployer";
  if (executable.type !== "contractExecutableWasm" || executable.wasmHash.toString() !== SMART_ACCOUNT_WASM) return "it doesn't run the smart account code Veltrin supports";
  const [signers, policies, ...rest] = constructorArgs;
  if (!signers || !policies || rest.length > 0) return "its constructor isn't one signer list and one policy map";
  const keyData = birthSigner(signers);
  if (typeof keyData === "string") return keyData;
  if (policies.type !== "scvMap" || (policies.map ?? []).length !== 0) return "its constructor installs a policy, which /start never does";
  if (!sameBytes(salt.toBytes(), hash(keyData.subarray(P256_PUBLIC_KEY_BYTES)))) return "its address isn't the one its passkey's credential id derives";
  return keyData;
}

/**
 * Why a deployment isn't one /start makes, or null if it is: the kit's deployer, the account code Veltrin
 * supports, one passkey as the only signer, no policies, and a salt that is the hash of that passkey's
 * credential id, so the address belongs to that passkey and nothing else is on the account at birth.
 */
export function accountBirthProblem(create: xdr.CreateContractArgsV2): string | null {
  const keyData = birthKeyData(create);
  return typeof keyData === "string" ? keyData : null;
}

/** The address a deployment creates, or null if it isn't deployed by an address. */
export function createdBy(create: xdr.CreateContractArgsV2): string | null {
  const preimage = create.contractIdPreimage;
  if (preimage.type !== "contractIdPreimageFromAddress") return null;
  return contractAddress(Address.fromScAddress(preimage.fromAddress.address).toString(), preimage.fromAddress.salt.toBytes());
}

function transactionOf(envelope: xdr.TransactionEnvelope): xdr.Transaction | null {
  if (envelope.type === "envelopeTypeTx") return envelope.v1.tx;
  if (envelope.type === "envelopeTypeTxFeeBump") return envelope.feeBump.tx.innerTx.v1.tx;
  return null;
}

/**
 * Why `account` wasn't born the way /start makes accounts, read from the envelope of the transaction said
 * to create it, or null if it was. The caller reads the envelope from the network, so a wrong claim fails
 * here. Given `passkeyKey`, the 65-byte public key of the passkey that made the account, the account's one
 * signer at birth must be that key too.
 */
export function birthProblem(envelopeXdr: string, account: string, passkeyKey?: Uint8Array): string | null {
  let transaction: xdr.Transaction | null;
  try {
    transaction = transactionOf(xdr.TransactionEnvelope.fromXdr(envelopeXdr, "base64"));
  } catch {
    return "its creation transaction can't be read";
  }
  if (!transaction) return "its creation transaction is of a kind that can't create a contract";
  const creations = transaction.operations.flatMap(({ body }) => {
    if (body.type !== "invokeHostFunction") return [];
    const func = body.invokeHostFunctionOp.hostFunction;
    return func.type === "hostFunctionTypeCreateContractV2" && createdBy(func.createContractV2) === account ? [func.createContractV2] : [];
  });
  if (creations.length !== 1) return "that transaction didn't create this account";
  const keyData = birthKeyData(creations[0]!);
  if (typeof keyData === "string") return keyData;
  if (passkeyKey && !sameBytes(keyData.subarray(0, P256_PUBLIC_KEY_BYTES), passkeyKey)) return "its signer at birth isn't the passkey that made it";
  return null;
}
