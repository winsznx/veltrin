import type { Cadence } from "@veltrin/domain/schedule";
import type { State } from "@veltrin/domain/transfer";
import type { Database } from "./database.ts";

export interface NewSchedule {
  vault: string;
  destination: string;
  recipient: string;
  /** CCTP units. */
  amount: bigint;
  everyDays: Cadence;
  startsOn: string;
  endsOn: string | null;
  /** CCTP units. */
  maxTotal: bigint;
  allowCredit: boolean;
  memo: string;
  /** The hash of the transaction the owner signs to confirm the schedule. It's never sent. */
  consentHash: string;
}

export interface Schedule extends NewSchedule {
  id: string;
  createdAt: Date;
  /** When the owner's signature was checked. Until then the schedule isn't listed or quoted. */
  confirmedAt: Date | null;
  /** The hash of the transaction the owner signs to cancel the schedule, once asked for. It's never sent. */
  cancelHash: string | null;
  /** When the owner's cancellation was checked. From then on the schedule isn't listed or quoted. */
  cancelledAt: Date | null;
}

/** A run that has a claimed quote. Runs with none are only due dates. */
export interface ClaimedRun {
  dueOn: string;
  quote: string;
  /** CCTP units the quote promised. */
  net: bigint;
  transfer: string | null;
  state: State | null;
}

type Row = Record<string, unknown>;

const day = (value: unknown): string => (value as Date).toISOString().slice(0, 10);

function toSchedule(row: Row): Schedule {
  return {
    id: row.id as string,
    vault: row.vault as string,
    destination: row.destination as string,
    recipient: row.recipient as string,
    amount: BigInt(row.amount as string),
    everyDays: row.every_days as Cadence,
    startsOn: day(row.starts_on),
    endsOn: row.ends_on === null ? null : day(row.ends_on),
    maxTotal: BigInt(row.max_total as string),
    allowCredit: row.allow_credit as boolean,
    memo: row.memo as string,
    consentHash: (row.consent_hash as string | null) ?? "",
    createdAt: row.created_at as Date,
    confirmedAt: (row.confirmed_at as Date | null) ?? null,
    cancelHash: (row.cancel_hash as string | null) ?? null,
    cancelledAt: (row.cancelled_at as Date | null) ?? null,
  };
}

export async function createSchedule(sql: Database, input: NewSchedule): Promise<Schedule> {
  const [row] = await sql<Row[]>`
    INSERT INTO schedules ${sql({
      vault: input.vault,
      destination: input.destination,
      recipient: input.recipient,
      amount: input.amount.toString(),
      every_days: input.everyDays,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      max_total: input.maxTotal.toString(),
      allow_credit: input.allowCredit,
      memo: input.memo,
      consent_hash: input.consentHash,
    })}
    RETURNING *`;
  return toSchedule(row!);
}

/** Marks the owner's signature as checked. Returns false if it already was. */
export async function confirmSchedule(sql: Database, id: string): Promise<boolean> {
  const rows = await sql`UPDATE schedules SET confirmed_at = now() WHERE id = ${id} AND confirmed_at IS NULL RETURNING id`;
  return rows.length === 1;
}

/** Keeps the consent the owner signs to cancel. A new ask replaces an unsigned one. */
export async function askToCancel(sql: Database, id: string, cancelHash: string): Promise<void> {
  await sql`UPDATE schedules SET cancel_hash = ${cancelHash} WHERE id = ${id} AND cancelled_at IS NULL`;
}

/** Marks the owner's cancellation as checked. Returns false if it already was. */
export async function cancelSchedule(sql: Database, id: string): Promise<boolean> {
  const rows = await sql`UPDATE schedules SET cancelled_at = now() WHERE id = ${id} AND cancelled_at IS NULL RETURNING id`;
  return rows.length === 1;
}

export async function findSchedule(sql: Database, id: string): Promise<Schedule | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM schedules WHERE id = ${id}`;
  return row && toSchedule(row);
}

export async function listSchedules(sql: Database, vault: string, limit: number): Promise<Schedule[]> {
  const rows = await sql<Row[]>`SELECT * FROM schedules WHERE vault = ${vault} AND confirmed_at IS NOT NULL AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toSchedule);
}

/** Every run of the schedule that has a claimed quote, with the transfer it became. */
export async function claimedRuns(sql: Database, schedule: string): Promise<ClaimedRun[]> {
  const rows = await sql<Row[]>`
    SELECT runs.due_on, runs.quote_id, quotes.net, quotes.transfer_id, transfers.state
    FROM schedule_runs runs
    JOIN quotes ON quotes.id = runs.quote_id
    LEFT JOIN transfers ON transfers.id = quotes.transfer_id
    WHERE runs.schedule_id = ${schedule}
    ORDER BY runs.due_on`;
  return rows.map((row) => ({
    dueOn: day(row.due_on),
    quote: row.quote_id as string,
    net: BigInt(row.net as string),
    transfer: (row.transfer_id as string | null) ?? null,
    state: (row.state as State | null) ?? null,
  }));
}

/** Claims the run for this quote. False if another quote already holds it. */
export async function claimRun(sql: Database, schedule: string, dueOn: string, quote: string): Promise<boolean> {
  const claimed = await sql`
    INSERT INTO schedule_runs (schedule_id, due_on, quote_id)
    VALUES (${schedule}, ${dueOn}, ${quote})
    ON CONFLICT (schedule_id, due_on) DO NOTHING
    RETURNING quote_id`;
  return claimed.length === 1;
}

/** Frees the run for another quote, for a payment that will never land: one the network refused, or whose burn failed or expired. */
export async function releaseRun(sql: Database, quote: string): Promise<void> {
  await sql`DELETE FROM schedule_runs WHERE quote_id = ${quote}`;
}

/** The schedule run a transfer paid, for its receipt. */
export async function runOfTransfer(sql: Database, transfer: string): Promise<{ schedule: Schedule; dueOn: string } | undefined> {
  const [row] = await sql<Row[]>`
    SELECT schedules.*, runs.due_on AS run_due_on
    FROM schedule_runs runs
    JOIN quotes ON quotes.id = runs.quote_id
    JOIN schedules ON schedules.id = runs.schedule_id
    WHERE quotes.transfer_id = ${transfer}`;
  return row && { schedule: toSchedule(row), dueOn: day(row.run_due_on) };
}
