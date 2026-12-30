/**
 * Passkey accounts in the browser. smart-account-kit makes the account, with the passkey on its first
 * rule and the kit's shared deployer, which fixes the account's address from the passkey alone. Each
 * passkey added later gets a rule of its own, so any one of them signs alone. After that Veltrin
 * signs on its own: the passkey signs auth entries through WebAuthn, the recovery key
 * signs alone under the account's recovery rule, and Veltrin's fee relay sends each call. The chain
 * is the record of who signs, so nothing here keeps keys.
 */
import { Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import { MemoryStorage, SmartAccountKit } from "smart-account-kit";
import { birthProblem } from "../../../../packages/chains/src/account-birth.ts";
import { addPasskeyRule, addRecoveryRule, nextSharedPasskey, passkeyStanding, removeSigner } from "../../../../packages/chains/src/account-rules.ts";
import { askedOf, askedProblem, type Ask, type Asked } from "../../../../packages/chains/src/asked.ts";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM, STELLAR, WEBAUTHN_VERIFIER } from "../../../../packages/chains/src/network.ts";
import { entryAddress, signAccountEntry } from "../../../../packages/chains/src/smart-account.ts";
import { api, ApiError, RELAY_URL, type AccountRule, type AccountRules, type ForSigners } from "./api.ts";
import {
  accountOfPasskey,
  accountOfUserHandle,
  addedRuleId,
  assertionSignedBy,
  entryAccount,
  fromBase64Url,
  passkeyPublicKey,
  signWithPasskey,
  toBase64Url,
  type Assertion,
  type Passkey,
} from "./passkey-sign.ts";
import type { RecoveryKey } from "./recovery-key.ts";

/** A smart account and the passkey on this device that signs for it. */
export interface PasskeyOwner {
  account: string;
  passkey: Passkey;
}

/** What the fee relay answered for one call. */
export interface Sent {
  hash: string;
  ledger: number | null;
  confirmed: boolean;
}

/** A passkey or account step that stopped, worded for the person in front of it. */
export class PasskeyError extends Error {}

const APP_NAME = "Veltrin";
const USER_NAME = "Veltrin account";
const PROMPT_MS = 120_000;
/** About ten minutes of ledgers: long enough to sign every entry of one call, short enough to be useless later. */
const SIGNATURE_LEDGERS = 120;
const LOOKUPS = 20;
const LOOKUP_GAP_MS = 1_500;

const rpId = (): string => location.hostname;
const randomChallenge = (): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(32));
const bufferOf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let made: SmartAccountKit | null = null;

function kit(): SmartAccountKit {
  made ??= new SmartAccountKit({
    rpcUrl: STELLAR.rpcUrl,
    networkPassphrase: STELLAR.passphrase,
    accountWasmHash: SMART_ACCOUNT_WASM,
    webauthnVerifierAddress: WEBAUTHN_VERIFIER,
    ed25519VerifierAddress: ED25519_VERIFIER,
    relayerUrl: RELAY_URL,
    rpId: rpId(),
    rpName: APP_NAME,
    storage: new MemoryStorage(),
    indexerUrl: false,
  });
  return made;
}

let server: rpc.Server | null = null;
const chain = (): rpc.Server => (server ??= new rpc.Server(STELLAR.rpcUrl));

function explain(error: unknown): PasskeyError {
  if (error instanceof PasskeyError) return error;
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "NotAllowedError" || /not allowed|cancel|timed out|abort/i.test(message)) return new PasskeyError("You closed the passkey prompt, or it timed out. Nothing was signed.");
  if (name === "InvalidStateError") return new PasskeyError("This device already has a passkey for this account. Sign in with it instead.");
  if (name === "SecurityError") return new PasskeyError("Passkeys for Veltrin work on veltrin.xyz only. Open the app there and try again.");
  if (name === "NotSupportedError") return new PasskeyError("This browser can't make the kind of passkey the account needs. Try Safari or Chrome.");
  if (error instanceof ApiError) return new PasskeyError(error.message);
  return new PasskeyError(`The passkey step stopped: ${message}`);
}

async function guarded<T>(step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw explain(error);
  }
}

/** The passkey signs `challenge`, which must be one of this account's passkeys. */
function asserter(credentialId: string): (challenge: Uint8Array) => Promise<Assertion> {
  return async (challenge) => {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: bufferOf(challenge),
        rpId: rpId(),
        allowCredentials: [{ type: "public-key", id: bufferOf(fromBase64Url(credentialId)) }],
        userVerification: "required",
        timeout: PROMPT_MS,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) throw new PasskeyError("The passkey didn't sign. Nothing was sent.");
    const { authenticatorData, clientDataJSON, signature } = credential.response;
    return { authenticatorData: new Uint8Array(authenticatorData), clientDataJSON: new Uint8Array(clientDataJSON), signature: new Uint8Array(signature) };
  };
}

/** The ledger an account's signatures stop working after. */
async function expiration(): Promise<number> {
  const { sequence } = await chain().getLatestLedger();
  return sequence + SIGNATURE_LEDGERS;
}

/**
 * Auth entries ready for the passkey: every network read is done, so `sign` opens the passkey prompt
 * at once. Safari shows a passkey prompt only inside the tap that asks for it, so call `sign` straight
 * from a click handler, with nothing awaited before it.
 */
export interface Signing {
  /** How many entries the passkey signs, one prompt each. */
  count: number;
  sign(): Promise<string[]>;
}

/**
 * Refuses any of the account's entries that isn't one of the calls the person asked for, before any
 * key signs. The API builds the entries, so this is what stops a wrong one from being signed.
 */
function checkAsked(account: string, auth: readonly string[], asked: readonly Asked[]): void {
  for (const entry of auth) {
    if (entryAccount(entry) !== account) continue;
    const problem = askedProblem(xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64"), asked);
    if (problem) throw new PasskeyError(`This isn't the change you asked for, so nothing was signed: ${problem}.`);
  }
}

/** Readies the account's entries for its passkey, under its own rule. Entries for anyone else pass through unsigned. */
async function readySigning({ account, passkey }: PasskeyOwner, auth: readonly string[], rule: number): Promise<Signing> {
  const until = await guarded(expiration);
  const mine = (entry: string): boolean => entryAccount(entry) === account;
  return {
    count: auth.filter(mine).length,
    sign: () =>
      guarded(async () => {
        const signed: string[] = [];
        for (const entry of auth) signed.push(mine(entry) ? await signWithPasskey(entry, passkey, rule, until, asserter(passkey.credentialId)) : entry);
        return signed;
      }),
  };
}

/** Readies the account's entries for its passkey, once each is one of the calls the person asked for in `asks`. */
export async function prepareSigning(owner: PasskeyOwner, auth: readonly string[], asks: readonly Ask[]): Promise<Signing> {
  const { rule } = await passkeyOn(owner.account, owner.passkey.credentialId);
  checkAsked(owner.account, auth, asks.map((ask) => askedOf(owner.account, ask, rule)));
  return readySigning(owner, auth, rule);
}

/** A call the API built for the account, readied for its passkey. */
export interface PreparedCall {
  label: string;
  func: string;
  signing: Signing;
}

export async function prepareCall(owner: PasskeyOwner, { label, func, auth }: ForSigners, asks: readonly Ask[]): Promise<PreparedCall> {
  return { label, func, signing: await prepareSigning(owner, auth, asks) };
}

/** Signs a readied call with the passkey and sends it through the fee relay. Call it from the tap. */
export async function sendCall({ func, signing }: PreparedCall): Promise<Sent> {
  const auth = await signing.sign();
  return guarded(() => relay(func, auth));
}

/** Sends a signed call through Veltrin's fee relay, and waits for the ledger if the relay didn't. */
export async function relay(func: string, auth: readonly string[]): Promise<Sent> {
  const { data } = await api.post<{ success: true; data: { hash: string; status: string; ledger?: number } }>("/relay", { func, auth });
  if (data.status === "SUCCESS") return { hash: data.hash, ledger: data.ledger ?? null, confirmed: true };
  const landed = await landedTransaction(data.hash);
  return { hash: data.hash, ledger: landed?.ledger ?? null, confirmed: landed !== null };
}

/** The transaction once a ledger shows it succeeded, or null if that isn't known yet. A look-up that fails says nothing about it, so the wait goes on. */
async function landedTransaction(hash: string): Promise<rpc.Api.GetSuccessfulTransactionResponse | null> {
  for (let attempt = 0; attempt < LOOKUPS; attempt += 1) {
    const found = await chain()
      .getTransaction(hash)
      .catch((error: unknown) => {
        console.warn(`looking up ${hash} failed`, error);
        return null;
      });
    if (found?.status === rpc.Api.GetTransactionStatus.SUCCESS) return found;
    if (found?.status === rpc.Api.GetTransactionStatus.FAILED) throw new PasskeyError(`The network ran it and it failed, so nothing changed. Transaction ${hash}`);
    await wait(LOOKUP_GAP_MS);
  }
  return null;
}

/** The id of the rule an `add_context_rule` call added, read from the transaction that landed it. */
export async function addedRule(hash: string): Promise<number> {
  const landed = await landedTransaction(hash);
  if (!landed?.returnValue) throw new PasskeyError(`The network hasn't shown transaction ${hash} yet. Refresh in a minute to see the rule.`);
  return addedRuleId(landed.returnValue);
}

/**
 * Makes a passkey on this device and the smart account it signs for, sent through Veltrin's fee
 * relay. The passkey is discoverable, so any device it syncs to can sign in with it. Call it from the
 * tap: the passkey prompt opens first.
 */
export async function createAccount(): Promise<PasskeyOwner & { hash: string }> {
  const created = await guarded(() => kit().createWallet(APP_NAME, USER_NAME, { autoSubmit: true, authenticatorSelection: { residentKey: "required" } }));
  const result = created.submitResult;
  if (!result?.success) throw new PasskeyError(`Your passkey was made, but the account wasn't: ${result ? result.error.message : "the fee relay sent nothing back"}. Try again.`);
  const landed = await guarded(() => landedTransaction(result.hash));
  if (!landed) throw new PasskeyError(`The network hasn't shown your new account yet. Sign in with your passkey in a minute. Transaction ${result.hash}`);
  const problem = birthProblem(landed.envelopeXdr.toXdr("base64"), created.contractId, created.publicKey);
  if (problem) throw untrusted(problem);
  return { account: created.contractId, passkey: { credentialId: created.credentialId, publicKey: toBase64Url(created.publicKey) }, hash: result.hash };
}

const untrusted = (problem: string): PasskeyError =>
  new PasskeyError(`This account wasn't made the way Veltrin makes passkey accounts, so don't send it anything: ${problem}. Make a new one on /start.`);

const TRANSACTION_HASH = /^[0-9a-f]{64}$/;

interface HorizonTransaction {
  successful: boolean;
  envelope_xdr: string;
}

const isHorizonTransaction = (body: unknown): body is HorizonTransaction =>
  typeof body === "object" && body !== null && "successful" in body && typeof body.successful === "boolean" && "envelope_xdr" in body && typeof body.envelope_xdr === "string";

/**
 * The envelope of a transaction that succeeded, or null if it failed or the network doesn't know it.
 * RPC keeps about a week of transactions, so an older one is read from Horizon's history.
 */
async function succeededEnvelope(hash: string): Promise<string | null> {
  if (!TRANSACTION_HASH.test(hash)) return null;
  const found = await chain().getTransaction(hash);
  if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) return found.envelopeXdr.toXdr("base64");
  if (found.status === rpc.Api.GetTransactionStatus.FAILED) return null;
  const response = await fetch(new URL(`/transactions/${hash}`, STELLAR.horizonUrl));
  if (response.status === 404) return null;
  if (!response.ok) throw new PasskeyError(`The network's history didn't answer for transaction ${hash}. Try again in a minute.`);
  const body: unknown = await response.json();
  return isHorizonTransaction(body) && body.successful ? body.envelope_xdr : null;
}

/**
 * Refuses an account that wasn't born the way /start makes accounts: one passkey and no policies,
 * from smart-account-kit's deployer. That deployer is shared and its seed is public, so anyone can
 * deploy at a passkey's address with signers of their own, and only the transaction that created the
 * account shows what it started with. The API names the transactions its relay sent; the network
 * says which one created the account and what was in it. Given `passkeyKey`, the one signer at birth
 * must be that key.
 */
async function checkBirth(account: string, passkeyKey?: Uint8Array): Promise<void> {
  let hashes: string[];
  try {
    ({ hashes } = await api.get<{ hashes: string[] }>(`/accounts/${account}/birth`));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new PasskeyError("Veltrin's fee relay didn't make this account, so Veltrin can't check how it began. Make a new one on /start.");
    throw explain(error);
  }
  let problem = "the network shows no transaction that created it";
  for (const hash of hashes) {
    const envelope = await guarded(() => succeededEnvelope(hash));
    if (envelope === null) continue;
    const found = birthProblem(envelope, account, passkeyKey);
    if (found === null) return;
    problem = found;
  }
  throw untrusted(problem);
}

const rulesOf = async (account: string): Promise<AccountRule[]> => (await guarded(() => api.get<AccountRules>(`/accounts/${account}/rules`))).rules;

/** The passkey as the account holds it, with the rule it signs alone under. Refuses one that can't sign alone. */
async function passkeyOn(account: string, credentialId: string): Promise<{ passkey: Passkey; rule: number }> {
  let rules: AccountRule[];
  try {
    ({ rules } = await api.get<AccountRules>(`/accounts/${account}/rules`));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new PasskeyError("This passkey has no Veltrin account on testnet. If you saved a recovery key, use it below.");
    throw explain(error);
  }
  const standing = passkeyStanding(rules, credentialId);
  if (standing.kind === "shared")
    throw new PasskeyError("This passkey shares its rule with another one, so the account needs both to sign. Paste your recovery key at veltrin.xyz/recover to let each sign alone again.");
  if (standing.kind === "none") throw new PasskeyError("This passkey no longer signs for its account. Use your recovery key to add this device again.");
  return { passkey: { credentialId, publicKey: standing.publicKey }, rule: standing.rule };
}

/** Signs in with any passkey this device offers for Veltrin, and finds the account it signs for. */
export async function signIn(): Promise<PasskeyOwner> {
  return guarded(async () => {
    const challenge = randomChallenge();
    const credential = await navigator.credentials.get({ publicKey: { challenge, rpId: rpId(), userVerification: "required", timeout: PROMPT_MS } });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse)) throw new PasskeyError("The passkey didn't answer. Try again.");
    const credentialId = toBase64Url(new Uint8Array(credential.rawId));
    const { userHandle, authenticatorData, clientDataJSON, signature } = credential.response;
    const named = accountOfUserHandle(userHandle ? new Uint8Array(userHandle) : null);
    const account = named ?? accountOfPasskey(credentialId, kit().deployerPublicKey);
    const { passkey } = await passkeyOn(account, credentialId);
    const answer = { authenticatorData: new Uint8Array(authenticatorData), clientDataJSON: new Uint8Array(clientDataJSON), signature: new Uint8Array(signature) };
    if (!(await assertionSignedBy(answer, fromBase64Url(passkey.publicKey), challenge)))
      throw untrusted("its passkey signer has this passkey's id but someone else's key");
    await checkBirth(account, named ? undefined : fromBase64Url(passkey.publicKey));
    return { account, passkey };
  });
}

/**
 * A recovery key for the owner's account, made in this browser: a new Ed25519 key on a rule of its own
 * that can change the account's signers, with that rule's call readied for the passkey. The secret is
 * kept nowhere but here, for the owner to save. With `replace` it joins the recovery key the account has.
 */
export async function prepareRecoveryKey(owner: PasskeyOwner, replace = false): Promise<PreparedCall & { recovery: RecoveryKey }> {
  const key = Keypair.random();
  const { rule } = await passkeyOn(owner.account, owner.passkey.credentialId);
  const built = await guarded(() => api.post<ForSigners>(`/accounts/${owner.account}/recovery-rule`, { publicKey: key.publicKey(), replace }));
  checkAsked(owner.account, built.auth, [{ kind: "call", call: addRecoveryRule(owner.account, key.publicKey()) }]);
  return { label: built.label, func: built.func, signing: await readySigning(owner, built.auth, rule), recovery: { account: owner.account, secret: key.secret() } };
}

/** Removing another passkey's rule or a recovery key from the account, readied for the passkey that stays. */
export async function prepareRuleRemoval(owner: PasskeyOwner, ruleId: number): Promise<PreparedCall> {
  const built = await guarded(() => api.post<ForSigners>(`/accounts/${owner.account}/rules/${ruleId}/remove`));
  return prepareCall(owner, built, [{ kind: "remove_rule", ruleId }]);
}

/** The account's rule this recovery key signs under, or null if the chain shows none. */
function recoveryRuleOf(rules: readonly AccountRule[], { account, secret }: RecoveryKey): number | null {
  const publicKey = Keypair.fromSecret(secret).publicKey();
  const held = rules.find(
    ({ context, signers }) => context.kind === "call" && context.contract === account && signers.length === 1 && signers.some((signer) => signer.kind === "ed25519" && signer.publicKey === publicKey),
  );
  return held?.id ?? null;
}

/** Whether the chain shows this recovery key as a signer on its account. */
export async function holdsRecoveryKey(recovery: RecoveryKey): Promise<boolean> {
  return recoveryRuleOf(await rulesOf(recovery.account), recovery) !== null;
}

/** Refuses a recovery key that doesn't sign for its account, and says whether the account's passkeys share a rule and need separating. */
export async function checkRecoveryKey(recovery: RecoveryKey): Promise<{ shared: boolean }> {
  const rules = await rulesOf(recovery.account);
  if (recoveryRuleOf(rules, recovery) === null) throw new PasskeyError("That recovery key doesn't sign for this account. Check you pasted the text saved for it.");
  await checkBirth(recovery.account);
  return { shared: nextSharedPasskey(rules) !== null };
}

/** Signs `built` with the recovery key alone, once it's exactly `asked`, and waits for it to land. */
async function sendWithRecoveryKey({ account, secret }: RecoveryKey, rule: number, built: ForSigners, asked: Asked): Promise<void> {
  checkAsked(account, built.auth, [asked]);
  const until = await guarded(expiration);
  const signer = { verifier: ED25519_VERIFIER, key: Keypair.fromSecret(secret) };
  const auth = built.auth.map((entry) => {
    const parsed = xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64");
    return entryAddress(parsed) === account ? signAccountEntry(parsed, signer, rule, until).toXdr("base64") : entry;
  });
  const sent = await guarded(() => relay(built.func, auth));
  if (!sent.confirmed) throw new PasskeyError(`The network hasn't shown this change yet. Check transaction ${sent.hash} in a minute, then try again.`);
}

/** The most calls separating an account's passkeys takes: two for each of the 14 a rule can hold beside its first. */
const MAX_SEPARATION_CALLS = 28;

/**
 * Gives every passkey on a shared rule a rule of its own, signed by the recovery key alone, so each one
 * signs alone again. Each round reads the chain first, so one that stopped partway carries on.
 */
export async function separatePasskeys(recovery: RecoveryKey): Promise<void> {
  const { account } = recovery;
  for (let call = 0; call < MAX_SEPARATION_CALLS; call += 1) {
    const rules = await rulesOf(account);
    const shared = nextSharedPasskey(rules);
    if (!shared) return;
    const rule = recoveryRuleOf(rules, recovery);
    if (rule === null) throw new PasskeyError("That recovery key no longer signs for this account.");
    const { next } = await guarded(() => api.post<{ next: ForSigners | null }>(`/accounts/${account}/passkeys/separate`));
    if (!next) return;
    const expected = shared.hasOwnRule ? removeSigner(account, shared.rule, shared.signerId) : addPasskeyRule(account, fromBase64Url(shared.publicKey), fromBase64Url(shared.credentialId));
    await sendWithRecoveryKey(recovery, rule, next, { kind: "call", call: expected });
  }
  throw new PasskeyError("The account's passkeys still share a rule. Try again in a minute.");
}

/**
 * Makes a passkey on this device and gives it a rule of its own on the account, signed by the recovery
 * key alone, so it signs for everything by itself and any other passkey keeps working. Call it from
 * the tap: the passkey prompt opens first. The passkey carries the account's address, so signing in
 * with it later needs nothing else.
 */
export async function addPasskeyWithRecoveryKey(recovery: RecoveryKey): Promise<PasskeyOwner> {
  const { account } = recovery;
  const passkey = await guarded(async () => {
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId(), name: APP_NAME },
        user: { id: bufferOf(new TextEncoder().encode(account)), name: USER_NAME, displayName: USER_NAME },
        challenge: randomChallenge(),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        timeout: PROMPT_MS,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAttestationResponse)) throw new PasskeyError("No passkey was made. Try again.");
    const spki = credential.response.getPublicKey();
    if (!spki) throw new PasskeyError("This browser didn't share the new passkey's key. Try Safari or Chrome.");
    return { credentialId: toBase64Url(new Uint8Array(credential.rawId)), publicKey: passkeyPublicKey(new Uint8Array(spki)) };
  });
  const rule = recoveryRuleOf(await rulesOf(account), recovery);
  if (rule === null) throw new PasskeyError("That recovery key no longer signs for this account.");
  const built = await guarded(() => api.post<ForSigners>(`/accounts/${account}/passkeys`, passkey));
  await sendWithRecoveryKey(recovery, rule, built, { kind: "call", call: addPasskeyRule(account, fromBase64Url(passkey.publicKey), fromBase64Url(passkey.credentialId)) });
  return { account, passkey };
}
