import type postgres from "postgres";
import type { Database } from "./database.ts";
import { toJson } from "./json.ts";
import type { NewTransfer } from "./transfers.ts";

export type Json = postgres.JSONValue;

/** One event a vault published, decoded so JSON can hold it: integers as decimal strings, bytes as hex. */
export interface VaultEvent {
  id: string;
  vault: string;
  ledger: number;
  txHash: string;
  name: string;
  topics: postgres.JSONValue[];
  data: postgres.JSONValue;
  at: Date;
}

/** A call to a vault that reached the ledger and failed. */
export interface Refusal {
  txHash: string;
  vault: string;
  signer: string;
  byOwner: boolean;
  call: string;
  result: string;
  ledger: number;
  at: Date;
}

/** Where a reader stopped. `source` names the reader, such as `events:<vault>`. */
export interface Cursor {
  source: string;
  position: string;
}

type Row = Record<string, unknown>;

const toEvent = (row: Row): VaultEvent => ({
  id: row.id as string,
  vault: row.vault as string,
  ledger: row.ledger as number,
  txHash: row.tx_hash as string,
  name: row.name as string,
  topics: row.topics as postgres.JSONValue[],
  data: row.data as postgres.JSONValue,
  at: row.at as Date,
});

const toRefusal = (row: Row): Refusal => ({
  txHash: row.tx_hash as string,
  vault: row.vault as string,
  signer: row.signer as string,
  byOwner: row.by_owner as boolean,
  call: row.call as string,
  result: row.result as string,
  ledger: row.ledger as number,
  at: row.at as Date,
});

export async function readCursor(sql: Database, source: string): Promise<string | null> {
  const [row] = await sql<{ position: string }[]>`SELECT position FROM chain_cursors WHERE source = ${source}`;
  return row?.position ?? null;
}

/** Saves where a reader stopped, for one whose findings are safe to save twice. */
export async function saveCursor(sql: Database, cursor: Cursor): Promise<void> {
  await sql.begin((tx) => moveCursor(tx, cursor));
}

async function moveCursor(tx: postgres.TransactionSql, { source, position }: Cursor): Promise<void> {
  await tx`
    INSERT INTO chain_cursors (source, position) VALUES (${source}, ${position})
    ON CONFLICT (source) DO UPDATE SET position = EXCLUDED.position, updated_at = now()`;
}

/** A payout read from the chain, to be followed to its mint like one the app made. */
export interface OutsidePayout extends NewTransfer {
  /** When the burn landed, which is when the payment started. */
  at: Date;
}

/**
 * Saves a page of events, the payouts among them to follow, and where the page ended, together, so a
 * crash between them can't skip any. Repeats are ignored. The API registers every payout it sends
 * before sending it, so a payout with no transfer yet was made outside the app.
 */
export async function saveEvents(sql: Database, events: VaultEvent[], cursor: Cursor, payouts: OutsidePayout[] = []): Promise<void> {
  await sql.begin(async (tx) => {
    for (const { id, vault, ledger, txHash, name, topics, data, at } of events) {
      await tx`
        INSERT INTO vault_events (id, vault, ledger, tx_hash, name, topics, data, at)
        VALUES (${id}, ${vault}, ${ledger}, ${txHash}, ${name}, ${tx.json(toJson(topics))}, ${tx.json(toJson(data))}, ${at})
        ON CONFLICT (id) DO NOTHING`;
    }
    await insertPayouts(tx, payouts);
    await moveCursor(tx, cursor);
  });
}

/** Registers payouts already stored as events but not yet followed, such as those saved before the worker followed payouts. */
export async function registerPayouts(sql: Database, payouts: OutsidePayout[]): Promise<void> {
  await sql.begin((tx) => insertPayouts(tx, payouts));
}

async function insertPayouts(tx: postgres.TransactionSql, payouts: OutsidePayout[]): Promise<void> {
  for (const { at, ...payout } of payouts) {
    const [created] = await tx<{ id: string }[]>`
      INSERT INTO transfers ${tx({
        direction: payout.direction,
        speed: payout.speed,
        source_domain: payout.sourceDomain,
        destination_domain: payout.destinationDomain,
        source_tx: payout.sourceTx,
        source_valid_until: payout.sourceValidUntil,
        vault: payout.vault,
        recipient: payout.recipient,
        invoice: payout.invoice,
        amount: payout.amount === null ? null : payout.amount.toString(),
        made_outside_app: true,
        created_at: at,
        followed_at: new Date(),
      })}
      ON CONFLICT (source_domain, source_tx) DO NOTHING
      RETURNING id`;
    if (created) await tx`INSERT INTO transfer_events (transfer_id, to_state, at) VALUES (${created.id}, 'SOURCE_SUBMITTING', ${at})`;
  }
}

/** Saves a page of refusals and where it ended together. Repeats are ignored. */
export async function saveRefusals(sql: Database, refusals: Refusal[], cursor: Cursor): Promise<void> {
  await sql.begin(async (tx) => {
    for (const { txHash, vault, signer, byOwner, call, result, ledger, at } of refusals) {
      await tx`
        INSERT INTO vault_refusals (tx_hash, vault, signer, by_owner, call, result, ledger, at)
        VALUES (${txHash}, ${vault}, ${signer}, ${byOwner}, ${call}, ${result}, ${ledger}, ${at})
        ON CONFLICT (tx_hash) DO NOTHING`;
    }
    await moveCursor(tx, cursor);
  });
}

/** Every vault the app has a payment, an opened invoice or a confirmed schedule for, oldest first. */
export async function knownVaults(sql: Database): Promise<string[]> {
  const rows = await sql<{ vault: string }[]>`
    SELECT vault FROM (
      SELECT vault, created_at FROM transfers
      UNION ALL SELECT vault, created_at FROM invoices WHERE listed_at IS NOT NULL
      UNION ALL SELECT vault, created_at FROM schedules WHERE confirmed_at IS NOT NULL
    ) AS known
    GROUP BY vault ORDER BY min(created_at)`;
  return rows.map(({ vault }) => vault);
}

/** Payouts the vault published that no payment the app registered accounts for, newest first. */
export async function payoutsOutsideApp(sql: Database, vault: string, limit: number): Promise<VaultEvent[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM vault_events
    WHERE vault = ${vault} AND name = 'paid_out'
      AND tx_hash NOT IN (SELECT source_tx FROM transfers WHERE vault = ${vault})
    ORDER BY at DESC, id DESC LIMIT ${limit}`;
  return rows.map(toEvent);
}

/** Refused calls the app didn't send, newest first. */
export async function refusalsOutsideApp(sql: Database, vault: string, limit: number): Promise<Refusal[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM vault_refusals
    WHERE vault = ${vault} AND tx_hash NOT IN (SELECT source_tx FROM transfers WHERE vault = ${vault})
    ORDER BY at DESC, tx_hash DESC LIMIT ${limit}`;
  return rows.map(toRefusal);
}
