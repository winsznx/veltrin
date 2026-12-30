import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { accountBirthProblem } from "@veltrin/chains/account-birth";
import { contractAddress, vaultOf } from "@veltrin/chains/addresses";
import { SMART_ACCOUNT_WASM, STELLAR, VAULT_WASM } from "@veltrin/chains/network";
import { deployVaultOperation } from "@veltrin/chains/owner";
import { STELLAR_ASSET, SubmissionRejected } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { releaseSponsorship, requestDigest, reserveSponsorship, sponsorshipFull, settleSponsorship, unresolvedSponsorships, type SponsorCaps, type SponsorRefusal } from "@veltrin/store/sponsored";
import { RequestError } from "./payments.ts";
import { DailyAllowance } from "./rate-limit.ts";

/** Fees are in stroops: 10,000,000 make one XLM. */
export interface RelayCaps extends SponsorCaps {
  perTransaction: bigint;
  /** New smart accounts one client may have sponsored over a rolling day. */
  accountsPerClientPerDay: number;
}

/**
 * The most the fee account pays for one transaction, a day, and how many it sends an hour, in all and
 * for any one contract, and how many new accounts one client gets a day. A passkey deposit, the
 * dearest call the passkey gate made, was charged 0.2344732 XLM.
 */
export const RELAY_CAPS: RelayCaps = { perTransaction: 10_000_000n, perDay: 1_000_000_000n, perHour: 300, perContractPerHour: 30, accountsPerClientPerDay: 3 };

/**
 * The smart account calls it sponsors: changes to its rules, signers and policies, never `execute` or
 * `upgrade`. Nor `remove_policy`: taking Veltrin's vault policy off a rule would leave its scheduler a
 * signer with no limits, so a schedule is revoked with `remove_context_rule`, which removes both.
 */
const ACCOUNT_METHODS = new Set([
  "add_context_rule",
  "update_context_rule_name",
  "update_context_rule_valid_until",
  "remove_context_rule",
  "add_signer",
  "batch_add_signer",
  "remove_signer",
  "add_policy",
]);

const MAX_AUTH_ENTRIES = 8;

/**
 * Vault calls that borrow. They're sponsored only inside a quoted payment, which checks the pool's prices
 * against RedStone first, so /relay refuses them. Blend's own health check would still apply, but not the price check.
 */
const CREDIT_METHODS = new Set(["borrow", "borrow_and_pay_out", "sell_and_pay_out"]);
const UNQUOTED_CREDIT = "borrowing is sponsored only as part of a quoted payment, which checks prices first. Ask for a quote and pay it";

/** A transaction built around a request, simulated and ready to sign. */
export interface Assembled {
  hash: string;
  /** The fee it may be charged at most, in stroops. */
  maxFee: bigint;
  /** The end of its time bound, after which no ledger can include it. */
  validUntil: Date;
  envelope: string;
}

/** A relayed call's transaction, with what its simulation showed. */
export interface Rehearsed extends Assembled {
  /** The addresses whose auth entries the network checked and the call used. */
  authorizedBy: string[];
  /** Whether it changes anything on the ledger beyond using up those entries. */
  changes: boolean;
}

/** The network ran it but it failed. Its message is the simulation's or the ledger's own. */
export class Refused extends Error {}

/** What the relay needs from the chain, so it can be tested without one. */
export interface FeeRelayChain {
  /** The fee account, the source of every sponsored transaction. */
  readonly payer: string;
  /** The sha256 of the wasm `contract` runs, STELLAR_ASSET for an asset's contract, or null if there's no contract. */
  wasmOf(contract: string): Promise<string | null>;
  /** The owner in a vault's config. Refuses a vault wired to any contract Veltrin doesn't use. */
  vaultOwner(vault: string): Promise<string>;
  /** The payer's transaction for one host function and its auth entries, simulated with that auth enforced. Throws Refused. */
  assemble(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]): Promise<Rehearsed>;
  /** Signs and sends it, and waits for the ledger. Throws SubmissionRejected if the network refused it. After any other error it may still land. */
  send(assembled: Assembled): Promise<{ hash: string; status: string; ledger: number; charged: bigint }>;
  /** What became of a transaction sent after `sentAfter` that a ledger could include until `validUntil`. */
  outcome(hash: string, sentAfter: Date, validUntil: Date): Promise<Outcome>;
}

export type Outcome = { status: "landed"; ledger: number; charged: bigint } | { status: "failed"; charged: bigint } | { status: "expired" | "pending" };

export type BeforeSend = (sending: { hash: string; validUntil: Date }) => Promise<void>;

type Target =
  | { kind: "call"; contract: string; method: string }
  | { kind: "cash"; account: string; vault: string }
  | { kind: "deploy"; deployer: string; wasm: string; creates: string };

const CASH_ONLY = "the only USDC call sponsored is a smart account's transfer into its own Veltrin vault";
const XLM_ONLY_IN_VAULTS = "a call straight to the XLM contract isn't sponsored. XLM goes into a vault through the vault's own deposit, which is";
const otherAsset = (contract: string) => `${contract} is the contract of an asset Veltrin doesn't use. The fee relay pays only for XLM and USDC moving through Veltrin's vaults`;

const refuse = (status: number, message: string): never => {
  throw new RequestError(status, message);
};

const notSignedBy = (account: string) => `this call is sponsored only when ${account}, the account it acts for, signed it`;

const xlm = (stroops: bigint) => `${stroops / 10_000_000n}.${(stroops % 10_000_000n).toString().padStart(7, "0")}`.replace(/\.?0+$/, "");

/** Reads the kit's relayer request: one host function and its auth entries, each base64 XDR. */
export function readRelayRequest(input: unknown): { func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] } {
  const body = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : refuse(400, "the body must be an object");
  if ("xdr" in body) refuse(400, "this relay sends a host function with its auth entries, never a signed transaction");
  const { func, auth } = body;
  if (typeof func !== "string") refuse(400, "func must be a host function as base64 XDR");
  if (!Array.isArray(auth) || !auth.every((entry) => typeof entry === "string")) refuse(400, "auth must be a list of auth entries as base64 XDR");
  const entries = auth as string[];
  if (entries.length > MAX_AUTH_ENTRIES) refuse(400, `a request may carry at most ${MAX_AUTH_ENTRIES} auth entries`);
  try {
    return {
      func: xdr.HostFunction.fromXdr(Buffer.from(func as string, "base64")),
      auth: entries.map((entry) => xdr.SorobanAuthorizationEntry.fromXdr(Buffer.from(entry, "base64"))),
    };
  } catch {
    return refuse(400, "func or an auth entry is not valid XDR");
  }
}

/** The addresses that signed the entries. Refuses a call nobody signed, and any entry that would run on the fee account's authority. */
export function signersOf(auth: xdr.SorobanAuthorizationEntry[], payer: string): string[] {
  if (auth.length === 0) refuse(403, "a call is sponsored only when the account it acts for signed it, and this one carries no signature");
  return auth.map((entry) => {
    const { credentials } = entry;
    const signed =
      credentials.type === "sorobanCredentialsAddress" ? credentials.address : credentials.type === "sorobanCredentialsAddressV2" ? credentials.addressV2 : null;
    if (!signed) return refuse(403, "only address credentials are sponsored: an entry asked to run on the fee account's own authority");
    const signer = Address.fromScAddress(signed.address).toString();
    return signer === payer ? refuse(403, "no auth entry may be signed by the fee account") : signer;
  });
}

/** What a host function calls or deploys. Only those two kinds are sponsored. */
export function targetOf(func: xdr.HostFunction): Target {
  switch (func.type) {
    case "hostFunctionTypeInvokeContract": {
      const { contractAddress, functionName, args } = func.invokeContract;
      const contract = Address.fromScAddress(contractAddress).toString();
      if (!StrKey.isValidContract(contract)) return refuse(403, "only contract calls are sponsored");
      if (contract === STELLAR.usdc) return cashTarget(functionName.toString(), args);
      if (contract === STELLAR.xlm) return refuse(403, XLM_ONLY_IN_VAULTS);
      return { kind: "call", contract, method: functionName.toString() };
    }
    case "hostFunctionTypeCreateContractV2": {
      const { contractIdPreimage: preimage, executable } = func.createContractV2;
      if (preimage.type !== "contractIdPreimageFromAddress" || executable.type !== "contractExecutableWasm")
        return refuse(403, "only a contract deployed from uploaded code, by an address, is sponsored");
      const deployer = Address.fromScAddress(preimage.fromAddress.address).toString();
      return { kind: "deploy", deployer, wasm: executable.wasmHash.toString(), creates: contractAddress(deployer, preimage.fromAddress.salt.toBytes()) };
    }
    default:
      return refuse(403, "only a contract call or a contract deployment is sponsored");
  }
}

/** A passkey account adds cash with a plain USDC transfer into its vault, since cash is the USDC a vault holds. */
function cashTarget(method: string, args: xdr.ScVal[]): Target {
  const [from, to] = args;
  if (method !== "transfer" || args.length !== 3 || !from || !to) return refuse(403, CASH_ONLY);
  try {
    return { kind: "cash", account: Address.fromScVal(from).toString(), vault: Address.fromScVal(to).toString() };
  } catch {
    return refuse(403, CASH_ONLY);
  }
}

/**
 * Refuses anything but Veltrin's vault, the smart account code it supports, and a smart account's cash
 * going into its own vault. Returns the account the call acts for: a vault's owner, a smart account
 * changing itself, or the address a deployment is made from.
 */
export async function checkTarget(chain: FeeRelayChain, func: xdr.HostFunction, target: Target): Promise<string> {
  if (target.kind === "cash") {
    if (target.vault !== vaultOf(target.account)) refuse(403, CASH_ONLY);
    const [account, vault] = await Promise.all([chain.wasmOf(target.account), chain.wasmOf(target.vault)]);
    if (account !== SMART_ACCOUNT_WASM || vault !== VAULT_WASM) refuse(403, CASH_ONLY);
    await chain.vaultOwner(target.vault);
    return target.account;
  }
  if (target.kind === "deploy") {
    if (target.wasm === SMART_ACCOUNT_WASM) {
      const problem = func.type === "hostFunctionTypeCreateContractV2" ? accountBirthProblem(func.createContractV2) : "it isn't a deployment";
      if (problem) refuse(403, `only an account made the way /start makes it is sponsored, and this one isn't: ${problem}`);
      return target.deployer;
    }
    if (target.wasm !== VAULT_WASM) refuse(403, "only Veltrin's vault and smart account code are sponsored");
    const { body } = deployVaultOperation(target.deployer);
    if (body.type !== "invokeHostFunction" || !body.invokeHostFunctionOp.hostFunction.equals(func)) refuse(403, "a vault is sponsored only with the address and config Veltrin deploys it with");
    return target.deployer;
  }
  const wasm = (await chain.wasmOf(target.contract)) ?? refuse(404, `there is no contract at ${target.contract}`);
  if (wasm === VAULT_WASM) return chain.vaultOwner(target.contract);
  if (wasm === STELLAR_ASSET) refuse(403, otherAsset(target.contract));
  if (wasm !== SMART_ACCOUNT_WASM) refuse(403, "only Veltrin's vault and smart account code are sponsored");
  if (!ACCOUNT_METHODS.has(target.method)) refuse(403, `the smart account's ${target.method} isn't sponsored, only changes to its rules, signers and policies`);
  return target.contract;
}

const FULL: Record<SponsorRefusal, string> = {
  day: "Veltrin's fee account has spent today's allowance. Try again tomorrow",
  hour: "Veltrin's fee account is at its hourly limit. Try again in a few minutes",
  contract: "this contract is at its hourly limit for sponsored transactions. Try again later",
};

/**
 * Veltrin paying network fees on testnet. It sends a host function and its auth entries from the
 * fee account, one transaction at a time so the fee account's sequence never clashes, and only
 * within the caps. The reply is what smart-account-kit's RelayerClient reads.
 */
export class FeeRelay {
  readonly #sql: Database;
  readonly #chain: FeeRelayChain;
  readonly #caps: RelayCaps;
  readonly #accounts: DailyAllowance;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(sql: Database, chain: FeeRelayChain, caps: RelayCaps = RELAY_CAPS) {
    this.#sql = sql;
    this.#chain = chain;
    this.#caps = caps;
    this.#accounts = new DailyAllowance(caps.accountsPerClientPerDay);
  }

  /**
   * A request from /relay by `client`: anything `sponsor` sends, except a borrow that no quote checked,
   * and a new account only while the client is under its day's allowance.
   */
  async relay(input: unknown, client: string, now: () => Date = () => new Date()) {
    const { func, auth } = readRelayRequest(input);
    const target = targetOf(func);
    if (target.kind === "call" && CREDIT_METHODS.has(target.method)) refuse(403, UNQUOTED_CREDIT);
    if (target.kind !== "deploy" || target.wasm !== SMART_ACCOUNT_WASM) return this.sponsor(func, auth, now);
    const at = now().getTime();
    if (!this.#accounts.take(client, at))
      refuse(429, this.#accountsSpent());
    try {
      return await this.sponsor(func, auth, now);
    } catch (error) {
      this.#accounts.giveBack(client, at);
      throw error;
    }
  }

  /**
   * Why a new account asked for by `client` now would be refused, or null if it wouldn't. The page asks
   * before it opens the passkey prompt, so no one is left with a passkey for an account never made.
   */
  async newAccountRefusal(client: string, now: Date = new Date()): Promise<string | null> {
    if (this.#accounts.spent(client, now.getTime())) return this.#accountsSpent();
    // The account's address isn't known yet, and a new one has no hour of its own to fill.
    const full = await sponsorshipFull(this.#sql, { contract: "", maxFee: this.#caps.perTransaction }, this.#caps, now);
    return full && FULL[full];
  }

  #accountsSpent(): string {
    return `Veltrin sponsors ${this.#caps.accountsPerClientPerDay} new accounts a day for each connection, and this one has had them. Try again tomorrow, or sign in with a passkey you already have`;
  }

  /**
   * Sends one host function with its signed auth entries, under the same checks and caps as a relay
   * request. `beforeSend` runs once the transaction is built and booked, with its hash and time
   * bound, so a caller can record it first. If it throws, nothing is sent.
   */
  async sponsor(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[], now: () => Date = () => new Date(), beforeSend?: BeforeSend) {
    const signers = signersOf(auth, this.#chain.payer);
    const target = targetOf(func);
    const actsFor = await checkTarget(this.#chain, func, target);
    if (!signers.includes(actsFor)) refuse(403, notSignedBy(actsFor));
    // A deployment counts against the contract it creates. Every /start shares the kit's one deployer, so counting it there would let one script stop account creation for everyone.
    const booking = target.kind === "deploy" ? { contract: target.creates, deployed: target.creates } : { contract: target.kind === "cash" ? target.vault : target.contract };
    return this.serially(() => this.#send(func, auth, actsFor, booking, now, beforeSend));
  }

  /**
   * Runs `work` once every transaction the fee account sent before it has been answered, and holds
   * the next until it ends. Anything else that sends from the fee account goes through here too, so
   * no two of its transactions are ever built on one sequence number.
   */
  serially<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #send(
    func: xdr.HostFunction,
    auth: xdr.SorobanAuthorizationEntry[],
    actsFor: string,
    booking: { contract: string; deployed?: string },
    now: () => Date,
    beforeSend?: BeforeSend,
  ) {
    const assembled = await this.#assemble(func, auth);
    // Refused before it's booked, so no one but a vault's owner can use up what its hour allows.
    if (!assembled.changes) refuse(403, "this call changes nothing on the ledger, so there's no fee to pay. Read it from the network instead");
    if (!assembled.authorizedBy.includes(actsFor)) refuse(403, notSignedBy(actsFor));
    if (assembled.maxFee > this.#caps.perTransaction)
      refuse(422, `this would cost up to ${xlm(assembled.maxFee)} XLM in fees, past the ${xlm(this.#caps.perTransaction)} XLM Veltrin pays for one transaction`);
    const request = requestDigest(func.toXdr("base64"), auth.map((entry) => entry.toXdr("base64")));
    const full = await reserveSponsorship(this.#sql, { hash: assembled.hash, maxFee: assembled.maxFee, validUntil: assembled.validUntil, request, ...booking }, this.#caps, now());
    if (full) refuse(429, FULL[full]);
    if (beforeSend) {
      try {
        await beforeSend({ hash: assembled.hash, validUntil: assembled.validUntil });
      } catch (error) {
        await releaseSponsorship(this.#sql, assembled.hash);
        throw error;
      }
    }
    let sent;
    try {
      sent = await this.#chain.send(assembled);
    } catch (error) {
      console.error(error);
      // Without the network's refusal it can still land and be charged, so its booking stays until `resolve` finds out.
      if (!(error instanceof SubmissionRejected)) return { success: true, data: { hash: assembled.hash, status: "PENDING" } };
      await releaseSponsorship(this.#sql, assembled.hash);
      return refuse(502, "the network did not accept it. Nothing changed and no fee was paid. Try again");
    }
    await settleSponsorship(this.#sql, sent.hash, { charged: sent.charged, succeeded: sent.status === "SUCCESS" }, now());
    if (sent.status !== "SUCCESS") refuse(422, `the network ran it and it failed, so nothing changed. Transaction ${sent.hash}`);
    return { success: true, data: { hash: sent.hash, status: sent.status, ledger: sent.ledger } };
  }

  /**
   * Finds out what became of every booking the network never answered for, once its time bound has
   * passed: one that landed is settled with what it was charged, and one that never will is released.
   */
  async resolve(now: Date = new Date()): Promise<void> {
    for (const { hash, sentAt, validUntil } of await unresolvedSponsorships(this.#sql, now)) {
      try {
        const found = await this.#chain.outcome(hash, sentAt, validUntil);
        if (found.status === "expired") await releaseSponsorship(this.#sql, hash);
        if (found.status === "landed" || found.status === "failed") await settleSponsorship(this.#sql, hash, { charged: found.charged, succeeded: found.status === "landed" }, now);
      } catch (error) {
        console.error(error);
      }
    }
  }

  async #assemble(func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]): Promise<Rehearsed> {
    try {
      return await this.#chain.assemble(func, auth);
    } catch (error) {
      if (error instanceof Refused) return refuse(422, `the network would refuse this: ${error.message}`);
      throw error;
    }
  }
}
