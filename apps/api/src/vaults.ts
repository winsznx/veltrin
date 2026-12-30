import { StrKey } from "@stellar/stellar-sdk";
import { vaultOf, vaultsOf } from "@veltrin/chains/addresses";
import { STELLAR } from "@veltrin/chains/network";
import type { OwnerAction } from "@veltrin/chains/owner";
import { SubmissionRejected, type Unsigned } from "@veltrin/chains/stellar";
import { summarize } from "@veltrin/domain/position";
import { fundsState } from "@veltrin/domain/transfer";
import { formatUnits, parseUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import { payoutsOutsideApp, refusalsOutsideApp } from "@veltrin/store/chain-activity";
import { findInvoiceByKey } from "@veltrin/store/invoices";
import { findPrepared, savePrepared, takePrepared, type PreparedTransaction } from "@veltrin/store/prepared";
import { history, listByVault, paymentsAllocatedBy, type Transfer } from "@veltrin/store/transfers";
import { RequestError, type VaultHoldings } from "./payments.ts";
import { payoutOutsideApp, refusalOutsideApp } from "./chain-activity.ts";
import { receiptFor } from "./receipt.ts";

const STELLAR_DECIMALS = 7;
const CCTP_DECIMALS = 6;
const HEALTH_DECIMALS = 7;
const BASIS_POINTS = 10_000;
/** The health floor the planner keeps by default, so "credit" here is what a payment could really use. */
const MIN_HEALTH = 12_500_000n;
/** Long enough to read the wallet's prompt, short enough that the vault can't change much meanwhile. */
const SIGN_WITHIN_MS = 5 * 60_000;
const ACTIVITY_LIMIT = 50;

export interface Rule {
  repayBps: number;
  reserveBps: number;
  /** Most one invoice may repay, Stellar units. */
  maxRepay: bigint;
}

export interface VaultState {
  reserve: bigint;
  paused: boolean;
  rule: Rule | null;
}

export interface SentTransaction {
  hash: string;
  status: string;
  ledger: number;
  result: unknown;
}

/** What the vault routes need from the chains, so they can be tested without one. */
/** A host function and the auth entries its signers sign, each base64 XDR, for the fee relay to send once they're signed. */
export interface ForSigners {
  func: string;
  auth: string[];
}

export interface VaultChain {
  /** Refuses a contract that isn't a Veltrin vault, as `ownerOf` does. Reads Stellar only, so no other service can hold up a screen. */
  readHoldings(vault: string): Promise<VaultHoldings>;
  /** The account whose signature counts for the vault. */
  ownerOf(vault: string): Promise<string>;
  readVaultState(vault: string): Promise<VaultState>;
  buildOwnerCall(owner: string, vault: string, action: OwnerAction, validUntil: Date): Promise<Unsigned>;
  buildDeploy(owner: string, validUntil: Date): Promise<Unsigned>;
  /** The same action for an owner that is a smart account, which signs auth entries instead of a transaction. */
  buildOwnerCallForSigners(owner: string, vault: string, action: OwnerAction): Promise<ForSigners>;
  buildDeployForSigners(owner: string): Promise<ForSigners>;
  /** The hash of a signed envelope, or null if it can't be read. */
  hashOf(transaction: string): string | null;
  verify(transaction: string, hash: string, signer: string): string | null;
  /** Throws SubmissionRejected if the network refused it. After any other error it may still land. */
  sendAndWait(transaction: string): Promise<SentTransaction>;
  exists(contract: string): Promise<boolean>;
}

/**
 * The transactions this API built for an owner to sign. It relays only those, so it is never an
 * open relay. They live in the database, so any API instance can relay one, even after a restart.
 */
export class Prepared {
  readonly #sql: Database;

  constructor(sql: Database) {
    this.#sql = sql;
  }

  add(entry: PreparedTransaction, now: number): Promise<void> {
    return savePrepared(this.#sql, entry, new Date(now));
  }

  get(hash: string, now: number): Promise<PreparedTransaction | undefined> {
    return findPrepared(this.#sql, hash, new Date(now));
  }

  /** True for the one caller that gets to relay it. */
  take(hash: string, now: number): Promise<boolean> {
    return takePrepared(this.#sql, hash, new Date(now));
  }
}

const refuse = (message: string, status = 400): never => {
  throw new RequestError(status, message);
};

const stellar = (units: bigint) => formatUnits(units, STELLAR_DECIMALS);
const cctp = (units: bigint) => formatUnits(units, CCTP_DECIMALS);

export function requireVault(vault: string): string {
  if (!StrKey.isValidContract(vault)) refuse("that is not a contract address");
  return vault;
}

function inTransit(transfers: Transfer[]) {
  const moving = transfers.filter(({ state }) => ["in_transit", "unconfirmed"].includes(fundsState(state)));
  const sum = (direction: Transfer["direction"]) =>
    moving.filter((transfer) => transfer.direction === direction).reduce((total, { amount }) => total + (amount ?? 0n), 0n);
  return { out: cctp(sum("out")), in: cctp(sum("in")), count: moving.length };
}

/** Everything the overview shows, from one reading of the vault, the pool and the prices. */
export async function readPosition(sql: Database, chain: VaultChain, vault: string) {
  const [reading, state, transfers] = await Promise.all([
    chain.readHoldings(requireVault(vault)),
    chain.readVaultState(vault),
    listByVault(sql, vault, ACTIVITY_LIMIT),
  ]);
  const position = summarize({ ...reading.situation, reserve: state.reserve, creditBlockers: reading.prices.blockers }, MIN_HEALTH);
  const symbols = new Map(reading.prices.assets.map(({ asset, symbol }) => [asset, symbol]));
  const priced = (units: bigint | null) => (units === null ? null : formatUnits(units, position.priceDecimals));
  return {
    vault,
    owner: reading.owner,
    checkedAt: new Date(reading.prices.checkedAt * 1000).toISOString(),
    paused: state.paused,
    rule: state.rule && { repayBps: state.rule.repayBps, reserveBps: state.rule.reserveBps, maxRepay: stellar(state.rule.maxRepay) },
    cash: stellar(position.cash),
    reserve: stellar(position.reserve),
    debt: stellar(position.debt),
    credit: stellar(position.credit),
    poolFree: stellar(position.poolFree),
    creditLimitedBy: position.creditLimitedBy,
    payUpTo: stellar(position.payUpTo),
    health: position.health === null ? null : formatUnits(position.health, HEALTH_DECIMALS),
    minHealth: formatUnits(position.minHealth, HEALTH_DECIMALS),
    borrowRateYearly: formatUnits(position.borrowRate, HEALTH_DECIMALS),
    collateral: position.collateral.map(({ asset, amount, decimals, price, value }) => ({
      asset,
      symbol: symbols.get(asset) ?? (asset === STELLAR.xlm ? "XLM" : asset),
      amount: formatUnits(amount, decimals),
      price: priced(price),
      value: priced(value),
    })),
    collateralValue: priced(position.collateralValue),
    inTransit: inTransit(transfers),
    creditBlockers: position.creditBlockers,
    liquidating: reading.liquidating,
    prices: reading.prices,
  };
}

/** A vault's transfers as receipts, newest first, each with the invoice it paid if any. */
/**
 * The vault's payments through the app, and what the worker read from the chain that the app didn't
 * make: payouts the owner signed some other way and calls the vault refused. Newest first.
 */
export async function readActivity(sql: Database, vault: string) {
  const known = requireVault(vault);
  const [transfers, payouts, refusals] = await Promise.all([
    listByVault(sql, known, ACTIVITY_LIMIT),
    payoutsOutsideApp(sql, known, ACTIVITY_LIMIT),
    refusalsOutsideApp(sql, known, ACTIVITY_LIMIT),
  ]);
  const made = await Promise.all(
    transfers.map(async (transfer) => {
      const invoice = transfer.invoice && (await findInvoiceByKey(sql, transfer.invoice));
      return {
        kind: "transfer" as const,
        ...receiptFor(transfer, await history(sql, transfer.id), transfer.allocationTx ? Math.max(await paymentsAllocatedBy(sql, transfer.allocationTx), 1) : 1),
        createdAt: transfer.createdAt.toISOString(),
        invoice: invoice ? { id: invoice.id, title: invoice.title } : null,
      };
    }),
  );
  return [...made, ...payouts.map(payoutOutsideApp), ...refusals.map(refusalOutsideApp)]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, ACTIVITY_LIMIT);
}

/**
 * The account's vault: the newest one it deployed under any salt the project used, so an owner of
 * an older vault still finds it, or else the address a new one would get.
 */
/** A vault's owner: a Stellar account, or a smart account that signs with a passkey. */
export function requireOwner(owner: string): string {
  if (!StrKey.isValidEd25519PublicKey(owner) && !StrKey.isValidContract(owner)) refuse("that is not a Stellar account or a smart account");
  return owner;
}

export async function vaultFor(chain: VaultChain, account: string) {
  const addresses = vaultsOf(requireOwner(account));
  const deployed = await Promise.all(addresses.map((vault) => chain.exists(vault)));
  const found = addresses.find((_, index) => deployed[index]);
  return { owner: account, vault: found ?? vaultOf(account), deployed: found !== undefined };
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse("the body must be a JSON object");
  return value as Record<string, unknown>;
}

function units(body: Record<string, unknown>, field: string): bigint {
  const value = body[field];
  if (typeof value !== "string") return refuse(`${field} must be a decimal string`);
  let parsed;
  try {
    parsed = parseUnits(value, STELLAR_DECIMALS);
  } catch (error) {
    return refuse(`${field}: ${(error as Error).message}`);
  }
  return parsed;
}

function positive(body: Record<string, unknown>, field: string): bigint {
  const value = units(body, field);
  if (value <= 0n) refuse(`${field} must be above zero`);
  return value;
}

function basisPoints(body: Record<string, unknown>, field: string): number {
  const value = body[field];
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > BASIS_POINTS) refuse(`${field} must be a whole number from 0 to 10000`);
  return value as number;
}

/** Collateral the vault can hold. The pool takes other assets, but only XLM is tested here. */
const COLLATERAL: Record<string, string> = { XLM: STELLAR.xlm };

export function readAction(input: unknown): OwnerAction {
  const body = record(input);
  const collateral = () => COLLATERAL[String(body.asset)] ?? refuse(`asset must be one of ${Object.keys(COLLATERAL).join(", ")}`);
  switch (body.action) {
    case "deposit":
    case "withdraw":
      return { kind: body.action, asset: collateral(), amount: positive(body, "amount") };
    case "add_cash":
    case "withdraw_cash":
    case "repay":
    case "release_reserve":
      return { kind: body.action, amount: positive(body, "amount") };
    case "set_rule": {
      const repayBps = basisPoints(body, "repayBps");
      const reserveBps = basisPoints(body, "reserveBps");
      if (repayBps + reserveBps > BASIS_POINTS) refuse("repay and reserve together can't be more than 10000 basis points");
      return { kind: "set_rule", repayBps, reserveBps, maxRepay: units(body, "maxRepay") };
    }
    case "set_paused":
      if (typeof body.paused !== "boolean") refuse("paused must be true or false");
      return { kind: "set_paused", paused: body.paused as boolean };
    default:
      return refuse("action must be deposit, withdraw, add_cash, withdraw_cash, repay, release_reserve, set_rule or set_paused");
  }
}

const LABELS: Record<OwnerAction["kind"], string> = {
  deposit: "Add collateral",
  withdraw: "Withdraw collateral",
  add_cash: "Add cash",
  withdraw_cash: "Withdraw cash",
  repay: "Repay debt",
  release_reserve: "Move reserve to cash",
  set_rule: "Set the income rule",
  set_paused: "Pause or resume the rule",
  open_collection: "Open the invoice's address",
};

async function prepare(prepared: Prepared, signer: string, label: string, build: (validUntil: Date) => Promise<Unsigned>, now: number) {
  const validUntil = new Date(now + SIGN_WITHIN_MS);
  let built;
  try {
    built = await build(validUntil);
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this right now. Check the amount and try again", 409);
  }
  await prepared.add({ hash: built.hash, signer, validUntil, label }, now);
  return { label, signer, transaction: built.transaction, hash: built.hash, validUntil: validUntil.toISOString() };
}

/** A smart account's call and the entries it signs. It goes out through the fee relay, which checks it again. */
async function forSigners(signer: string, label: string, build: () => Promise<ForSigners>) {
  let built;
  try {
    built = await build();
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this right now. Check the amount and try again", 409);
  }
  return { label, signer, func: built.func, auth: built.auth };
}

/**
 * Builds the transaction for an owner action, simulated against the vault as it is now. A vault a
 * smart account owns gets the call and its auth entries instead, for the account to sign.
 */
export async function prepareAction(chain: VaultChain, prepared: Prepared, vault: string, action: OwnerAction, now = Date.now()) {
  const owner = await chain.ownerOf(requireVault(vault));
  if (StrKey.isValidContract(owner)) return forSigners(owner, LABELS[action.kind], () => chain.buildOwnerCallForSigners(owner, vault, action));
  return prepare(prepared, owner, LABELS[action.kind], (validUntil) => chain.buildOwnerCall(owner, vault, action, validUntil), now);
}

/** Builds the deployment of a vault on the current code. An owner of an older vault may still open one. */
export async function prepareDeploy(chain: VaultChain, prepared: Prepared, account: string, now = Date.now()) {
  const vault = vaultOf(requireOwner(account));
  if (await chain.exists(vault)) refuse("this account already has a vault on the current code", 409);
  if (StrKey.isValidContract(account)) return { vault, ...(await forSigners(account, "Create your vault", () => chain.buildDeployForSigners(account))) };
  return { vault, ...(await prepare(prepared, account, "Create your vault", (validUntil) => chain.buildDeploy(account, validUntil), now)) };
}

/** Sends a transaction only if this API prepared it and its signer signed it, then waits for the ledger. */
export async function relay(chain: VaultChain, prepared: Prepared, input: unknown, now = Date.now()) {
  const body = record(input);
  if (typeof body.transaction !== "string") refuse("transaction must be the signed envelope");
  const signed = body.transaction as string;
  const hash = chain.hashOf(signed) ?? refuse("the transaction could not be read");
  const unprepared = "this transaction wasn't prepared here or has expired. Ask for a new one";
  const entry = (await prepared.get(hash, now)) ?? refuse(unprepared, 409);
  const problem = chain.verify(signed, hash, entry.signer);
  if (problem) refuse(problem, 422);
  if (!(await prepared.take(hash, now))) refuse(unprepared, 409);
  let sent;
  try {
    sent = await chain.sendAndWait(signed);
  } catch (error) {
    console.error(error);
    if (error instanceof SubmissionRejected) refuse("the network did not accept it. Nothing changed. Ask for a new transaction and try again", 502);
    // Without the network's refusal it can still land, so it is never reported as nothing changed.
    return { label: entry.label, hash, ledger: null, result: null, confirmed: false };
  }
  if (sent.status !== "SUCCESS") refuse(`the network ran it and it failed, so nothing changed. Transaction ${sent.hash}`, 422);
  return { label: entry.label, hash: sent.hash, ledger: sent.ledger, result: sent.result, confirmed: true };
}
