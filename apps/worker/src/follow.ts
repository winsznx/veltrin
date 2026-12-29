import { StrKey } from "@stellar/stellar-sdk";
import { STELLAR } from "@veltrin/chains/network";
import { evmChainByDomain } from "@veltrin/chains/registry";
import type { Database } from "@veltrin/store/database";
import {
  knownVaults,
  payoutsOutsideApp,
  readCursor,
  registerPayouts,
  saveEvents,
  saveRefusals,
  type OutsidePayout,
  type VaultEvent,
} from "@veltrin/store/chain-activity";
import { getAddress } from "viem";
import type { Log } from "./worker.ts";

/** A call that reached the ledger and failed, as the signer's history on Horizon shows it. */
export interface FailedCall {
  txHash: string;
  signer: string;
  contract: string;
  call: string;
  result: string;
  ledger: number;
  at: Date;
}

export interface Page<T> {
  items: T[];
  /** Where the next page starts. */
  cursor: string;
  /** True when more history follows at once: the page hit its limit, or the reader stopped short of the newest. */
  full: boolean;
}

/** What the worker reads from Stellar to keep a vault's history, whether the app made the calls or not. */
export interface ChainHistory {
  /** The oldest ledger the RPC still holds events for. */
  oldestLedger(): Promise<number>;
  events(vault: string, from: { cursor: string } | { startLedger: number }): Promise<Page<VaultEvent>>;
  ownerOf(vault: string): Promise<string>;
  /** The account's failed transactions after `cursor`, oldest first, or from its first one. */
  failedCalls(account: string, cursor: string | null): Promise<Page<FailedCall>>;
}

export interface Following {
  history: ChainHistory;
  /** Accounts whose refused calls count besides each vault's owner, such as the stranger account the gates sign with. */
  accounts: string[];
}

/** Pages one source may read in a pass, so a long backfill still lets the other sources take their turn. */
const PAGES_PER_PASS = 20;

/** The ledger an RPC event cursor points into. Its first part is a TOID, with the ledger in the top 32 bits. */
export function cursorLedger(cursor: string): number {
  const [toid] = cursor.split("-");
  return Number(BigInt(toid ?? "0") >> 32n);
}

const STELLAR_UNITS_PER_CCTP_UNIT = 10n;

/**
 * The payment a PaidOut event starts, so the worker follows it to its mint like one the app made.
 * Its burn has landed, so it can't land later than that. Vault payouts all ask for standard finality.
 * A destination the registry doesn't know has no adapter to follow it with, so it stays an event only.
 */
export function payoutOf(event: VaultEvent): OutsidePayout | undefined {
  if (event.name !== "paid_out") return undefined;
  const [, domain, recipient] = event.topics as [string, number, string];
  if (!evmChainByDomain(domain)) return undefined;
  const { amount } = event.data as { amount: string };
  return {
    direction: "out",
    speed: "standard",
    sourceDomain: STELLAR.domain,
    destinationDomain: domain,
    sourceTx: event.txHash,
    sourceValidUntil: event.at,
    vault: event.vault,
    recipient: getAddress(`0x${recipient.slice(-40)}`),
    invoice: null,
    amount: BigInt(amount) / STELLAR_UNITS_PER_CCTP_UNIT,
    at: event.at,
  };
}

/** Stored payouts with no transfer to follow them, at most this many a pass. */
const UNFOLLOWED_PER_PASS = 50;

async function followEvents(sql: Database, history: ChainHistory, vault: string): Promise<number> {
  const source = `events:${vault}`;
  const unfollowed = (await payoutsOutsideApp(sql, vault, UNFOLLOWED_PER_PASS)).flatMap((event) => payoutOf(event) ?? []);
  if (unfollowed.length > 0) await registerPayouts(sql, unfollowed);
  let saved = unfollowed.length;
  for (let page = 0; page < PAGES_PER_PASS; page++) {
    const cursor = await readCursor(sql, source);
    const oldest = await history.oldestLedger();
    const from = cursor !== null && cursorLedger(cursor) >= oldest ? { cursor } : { startLedger: oldest };
    const { items, cursor: next, full } = await history.events(vault, from);
    await saveEvents(sql, items, { source, position: next }, items.flatMap((event) => payoutOf(event) ?? []));
    saved += items.length;
    if (!full) break;
  }
  return saved;
}

async function followCalls(sql: Database, history: ChainHistory, account: string, owners: Map<string, string>): Promise<number> {
  const source = `calls:${account}`;
  let saved = 0;
  for (let page = 0; page < PAGES_PER_PASS; page++) {
    const { items, cursor, full } = await history.failedCalls(account, await readCursor(sql, source));
    const refusals = items
      .filter(({ contract }) => owners.has(contract))
      .map(({ contract, ...call }) => ({ ...call, vault: contract, byOwner: owners.get(contract) === call.signer }));
    await saveRefusals(sql, refusals, { source, position: cursor });
    saved += refusals.length;
    if (!full) break;
  }
  return saved;
}

const BACKFILLED = "done";

/**
 * Horizon keeps a transaction history only for Stellar accounts. A smart account's calls are sent by
 * whoever pays their fee, Veltrin's fee relay for its own, so it has no failed transactions to read.
 */
const hasHorizonHistory = (account: string): boolean => StrKey.isValidEd25519PublicKey(account);

/**
 * Reads one signer's whole history on Horizon for one vault's refused calls, once, from the first
 * transaction Horizon holds. The shared cursor in `followCalls` only reads forward from wherever it
 * stood when the app learned of the vault, so without this a vault's earlier refusals would be missed.
 */
async function backfillCalls(sql: Database, history: ChainHistory, vault: string, account: string, owner: string): Promise<number> {
  const source = `backfill:${vault}:${account}`;
  let saved = 0;
  for (let page = 0; page < PAGES_PER_PASS; page++) {
    const cursor = await readCursor(sql, source);
    if (cursor === BACKFILLED) break;
    const { items, cursor: next, full } = await history.failedCalls(account, cursor);
    const refusals = items
      .filter(({ contract }) => contract === vault)
      .map(({ contract, ...call }) => ({ ...call, vault: contract, byOwner: call.signer === owner }));
    await saveRefusals(sql, refusals, { source, position: full ? next : BACKFILLED });
    saved += refusals.length;
    if (!full) break;
  }
  return saved;
}

/**
 * Reads every vault the app knows about: the events each published since the last pass, then the
 * failed calls of each owner that is a Stellar account and of the extra accounts. A source that fails is logged and tried
 * again next pass, so one bad read doesn't hold up the rest. `owners` carries over between passes,
 * since a vault's owner never changes. A vault the app learns of gets its events from the RPC's whole
 * window, and its signers' refused calls from the start of their history on Horizon.
 */
export async function followOnce(sql: Database, { history, accounts }: Following, owners: Map<string, string>, log: Log): Promise<void> {
  const vaults = await knownVaults(sql);
  const attempt = async (source: string, read: () => Promise<number>): Promise<void> => {
    try {
      const saved = await read();
      if (saved > 0) log("followed", { source, saved });
    } catch (error) {
      log("follow failed", { source, problem: error instanceof Error ? error.message.split("\n")[0]! : String(error) });
    }
  };
  for (const vault of vaults) {
    await attempt(`events:${vault}`, () => followEvents(sql, history, vault));
    if (!owners.has(vault))
      await attempt(`owner:${vault}`, async () => {
        owners.set(vault, await history.ownerOf(vault));
        return 0;
      });
  }
  const signers = [...new Set([...owners.values(), ...accounts])].filter(hasHorizonHistory);
  for (const vault of vaults) {
    const owner = owners.get(vault);
    if (owner === undefined) continue;
    for (const account of new Set([owner, ...accounts]))
      if (hasHorizonHistory(account)) await attempt(`backfill:${vault}:${account}`, () => backfillCalls(sql, history, vault, account, owner));
  }
  for (const account of signers) await attempt(`calls:${account}`, () => followCalls(sql, history, account, owners));
}
