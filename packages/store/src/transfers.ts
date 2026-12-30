import type { Speed } from "@veltrin/domain/finality";
import { SETTLED, canMove, type State } from "@veltrin/domain/transfer";
import type { Database } from "./database.ts";
import { toJson } from "./json.ts";

export interface NewTransfer {
  direction: "out" | "in";
  speed: Speed;
  sourceDomain: number;
  destinationDomain: number;
  sourceTx: string;
  sourceValidUntil: Date | null;
  vault: string;
  recipient: string;
  invoice: Uint8Array | null;
  amount: bigint | null;
}

export interface Transfer extends NewTransfer {
  id: string;
  state: State;
  nonce: string | null;
  message: string | null;
  attestation: string | null;
  destinationTx: string | null;
  delivered: bigint | null;
  /** Where on Stellar's ledger an incoming payment landed, by its mint's transaction order id. */
  deliveredPosition: bigint | null;
  allocationTx: string | null;
  allocation: Record<string, string> | null;
  problem: string | null;
  failures: number;
  stateSince: Date;
  createdAt: Date;
  /** Registered by the worker from the vault's own event, because the owner paid without the app. */
  madeOutsideApp: boolean;
  /** When the worker registered a payout made outside the app. Null for the app's own transfers. */
  followedAt: Date | null;
}

/** What a step may change besides the state itself. */
export type Patch = Partial<
  Pick<
    Transfer,
    "amount" | "nonce" | "message" | "attestation" | "destinationTx" | "delivered" | "deliveredPosition" | "allocationTx" | "allocation" | "problem"
  >
> & {
  /** Where on the ledger the allocation ran, kept with the allocation rather than the transfer. */
  allocationPosition?: bigint;
};

export interface Claim {
  transfer: Transfer;
  token: string;
}

export interface TransferEvent {
  from: State | null;
  to: State;
  detail: Record<string, unknown>;
  at: Date;
}

/** Another worker took this transfer over, so this one must not write to it. */
export class LeaseLostError extends Error {
  constructor(id: string) {
    super(`lease on transfer ${id} was lost`);
    this.name = "LeaseLostError";
  }
}

export class ConflictError extends Error {
  constructor(sourceTx: string) {
    super(`burn ${sourceTx} is already recorded with different terms`);
    this.name = "ConflictError";
  }
}

type Row = Record<string, unknown>;

/**
 * One transaction can burn into several invoices. `source_tx` is unique with its chain, and workers
 * still running older code rely on that, so each payment after the first is stored under the hash, this
 * mark and its recipient. Nothing outside this file sees the mark.
 */
const BATCH_MARK = "#";

function toTransfer(row: Row): Transfer {
  const units = (value: unknown) => (value === null ? null : BigInt(value as string));
  return {
    id: row.id as string,
    direction: row.direction as Transfer["direction"],
    speed: row.speed as Speed,
    sourceDomain: row.source_domain as number,
    destinationDomain: row.destination_domain as number,
    sourceTx: (row.source_tx as string).split(BATCH_MARK)[0]!,
    sourceValidUntil: row.source_valid_until as Date | null,
    vault: row.vault as string,
    recipient: row.recipient as string,
    invoice: row.invoice as Uint8Array | null,
    amount: units(row.amount),
    state: row.state as State,
    nonce: row.nonce as string | null,
    message: row.message as string | null,
    attestation: row.attestation as string | null,
    destinationTx: row.destination_tx as string | null,
    delivered: units(row.delivered),
    deliveredPosition: units(row.delivered_position),
    allocationTx: row.allocation_tx as string | null,
    allocation: row.allocation as Record<string, string> | null,
    problem: row.problem as string | null,
    failures: row.failures as number,
    stateSince: row.state_since as Date,
    createdAt: row.created_at as Date,
    madeOutsideApp: row.made_outside_app as boolean,
    followedAt: row.followed_at as Date | null,
  };
}

type ColumnPatch = Omit<Patch, "allocationPosition">;

const COLUMNS = {
  amount: "amount",
  nonce: "nonce",
  message: "message",
  attestation: "attestation",
  destinationTx: "destination_tx",
  delivered: "delivered",
  deliveredPosition: "delivered_position",
  allocationTx: "allocation_tx",
  allocation: "allocation",
  problem: "problem",
} as const satisfies Record<keyof ColumnPatch, string>;

function toColumns(sql: Database, patch: ColumnPatch): Row {
  const row: Row = {};
  for (const [key, value] of Object.entries(patch) as [keyof ColumnPatch, unknown][]) {
    if (value === undefined) continue;
    const isJson = key === "allocation" && value !== null;
    row[COLUMNS[key]] = isJson ? sql.json(toJson(value)) : typeof value === "bigint" ? value.toString() : value;
  }
  return row;
}

/**
 * Records a burn once. Repeating the same request returns the first record. A transaction that also
 * paid another invoice gets a record for each.
 */
export async function register(sql: Database, input: NewTransfer): Promise<Transfer> {
  const first = await registerAs(sql, input, input.sourceTx);
  const batched = input.direction === "in" && first.direction === "in" && first.recipient !== input.recipient;
  const transfer = batched ? await registerAs(sql, input, `${input.sourceTx}${BATCH_MARK}${input.recipient}`) : first;
  const same =
    transfer.direction === input.direction &&
    transfer.vault === input.vault &&
    transfer.recipient === input.recipient &&
    (input.amount === null || transfer.amount === null || transfer.amount === input.amount);
  if (!same) throw new ConflictError(input.sourceTx);
  return transfer;
}

/** Saves the burn under `sourceTx`, or returns whatever is already there. */
async function registerAs(sql: Database, input: NewTransfer, sourceTx: string): Promise<Transfer> {
  return sql.begin(async (tx) => {
    const [created] = await tx<Row[]>`
      INSERT INTO transfers ${tx({
        direction: input.direction,
        speed: input.speed,
        source_domain: input.sourceDomain,
        destination_domain: input.destinationDomain,
        source_tx: sourceTx,
        source_valid_until: input.sourceValidUntil,
        vault: input.vault,
        recipient: input.recipient,
        invoice: input.invoice,
        amount: input.amount === null ? null : input.amount.toString(),
      })}
      ON CONFLICT (source_domain, source_tx) DO NOTHING
      RETURNING *`;
    if (created) {
      await tx`INSERT INTO transfer_events (transfer_id, to_state) VALUES (${created.id as string}, 'SOURCE_SUBMITTING')`;
      return toTransfer(created);
    }

    const [existing] = await tx<Row[]>`
      SELECT * FROM transfers WHERE source_domain = ${input.sourceDomain} AND source_tx = ${sourceTx}`;
    return toTransfer(existing!);
  });
}

/** Leases the most overdue transfer, skipping any that another worker holds. */
export async function claim(sql: Database, leaseMs: number): Promise<Claim | undefined> {
  const [row] = await sql<Row[]>`
    UPDATE transfers
    SET lease_token = gen_random_uuid(), lease_until = now() + ${leaseMs} * interval '1 millisecond'
    WHERE id = (
      SELECT id FROM transfers
      WHERE state <> ALL (${SETTLED as string[]})
        AND next_attempt_at <= now()
        AND (lease_until IS NULL OR lease_until < now())
      ORDER BY next_attempt_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *`;
  return row && { transfer: toTransfer(row), token: row.lease_token as string };
}

/** Extends a lease that is still held. A lease that has already passed on stays lost. */
export async function renew(sql: Database, { transfer, token }: Claim, leaseMs: number): Promise<void> {
  await sql`
    UPDATE transfers SET lease_until = now() + ${leaseMs} * interval '1 millisecond'
    WHERE id = ${transfer.id} AND lease_token = ${token}`;
}

/** Moves a claimed transfer to its next state. The lease stays held until `postpone` or expiry. */
export async function advance(
  sql: Database,
  { transfer, token }: Claim,
  to: State,
  { allocationPosition, ...patch }: Patch = {},
  detail: Record<string, unknown> = {},
): Promise<Claim> {
  if (!canMove(transfer.state, to)) throw new Error(`transfer cannot move from ${transfer.state} to ${to}`);
  return sql.begin(async (tx) => {
    const columns = { ...toColumns(sql, { problem: null, ...patch }), state: to };
    const [row] = await tx<Row[]>`
      UPDATE transfers
      SET ${tx(columns)}, failures = 0, state_since = clock_timestamp()
      WHERE id = ${transfer.id} AND lease_token = ${token} AND state = ${transfer.state}
      RETURNING *`;
    if (!row) throw new LeaseLostError(transfer.id);
    const { allocationTx, allocation } = patch;
    if (allocationTx && allocation && transfer.invoice) {
      await tx`
        INSERT INTO allocations (tx, vault, invoice, received, repaid, reserved, released, position)
        VALUES (${allocationTx}, ${transfer.vault}, ${transfer.invoice}, ${allocation.received ?? "0"},
                ${allocation.repaid ?? "0"}, ${allocation.reserved ?? "0"}, ${allocation.released ?? "0"},
                ${allocationPosition?.toString() ?? null})
        ON CONFLICT (tx) DO NOTHING`;
    }
    await tx`
      INSERT INTO transfer_events (transfer_id, from_state, to_state, detail)
      VALUES (${transfer.id}, ${transfer.state}, ${to}, ${tx.json(toJson(detail))})`;
    return { transfer: toTransfer(row), token };
  });
}

/** Releases the lease, to look again after `delayMs`. */
export async function postpone(
  sql: Database,
  { transfer, token }: Claim,
  delayMs: number,
  problem: string | null = null,
): Promise<void> {
  await sql`
    UPDATE transfers
    SET next_attempt_at = now() + ${delayMs} * interval '1 millisecond', problem = ${problem},
        failures = CASE WHEN ${problem !== null} THEN failures + 1 ELSE failures END,
        lease_token = NULL, lease_until = NULL
    WHERE id = ${transfer.id} AND lease_token = ${token}`;
}

export async function find(sql: Database, id: string): Promise<Transfer | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM transfers WHERE id = ${id}`;
  return row && toTransfer(row);
}

export async function listReconciled(sql: Database): Promise<Transfer[]> {
  const rows = await sql<Row[]>`SELECT * FROM transfers WHERE state = 'RECONCILED' ORDER BY created_at`;
  return rows.map(toTransfer);
}

export async function history(sql: Database, id: string): Promise<TransferEvent[]> {
  const rows = await sql<Row[]>`
    SELECT from_state, to_state, detail, at FROM transfer_events WHERE transfer_id = ${id} ORDER BY sequence`;
  return rows.map((row) => ({
    from: row.from_state as State | null,
    to: row.to_state as State,
    detail: row.detail as Record<string, unknown>,
    at: row.at as Date,
  }));
}

/** A vault's transfers, newest first. */
export async function listByVault(sql: Database, vault: string, limit: number): Promise<Transfer[]> {
  const rows = await sql<Row[]>`SELECT * FROM transfers WHERE vault = ${vault} ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toTransfer);
}

/** Every payment that reached an invoice's collection, oldest first. */
export async function listByInvoice(sql: Database, invoice: Uint8Array): Promise<Transfer[]> {
  const rows = await sql<Row[]>`SELECT * FROM transfers WHERE invoice = ${invoice} ORDER BY created_at`;
  return rows.map(toTransfer);
}

/**
 * How long every settled payout to `destinationDomain` took, from the API registering the burn to
 * the worker confirming the mint, in seconds. Null before the first one.
 */
export async function deliveryTimes(sql: Database, destinationDomain: number) {
  const [row] = await sql<{ fastest: number | null; slowest: number | null; runs: string }[]>`
    SELECT round(min(seconds)::numeric, 1)::float AS fastest, round(max(seconds)::numeric, 1)::float AS slowest, count(*) AS runs
    FROM (
      SELECT extract(epoch FROM (delivered.at - registered.at)) AS seconds
      FROM transfers t
      JOIN transfer_events registered ON registered.transfer_id = t.id AND registered.from_state IS NULL
      JOIN transfer_events delivered ON delivered.transfer_id = t.id AND delivered.to_state = 'DELIVERY_CONFIRMED'
      WHERE t.direction = 'out' AND t.destination_domain = ${destinationDomain} AND NOT t.made_outside_app
    ) settled`;
  const runs = Number(row?.runs ?? 0);
  return runs === 0 ? null : { fastestSeconds: row!.fastest!, slowestSeconds: row!.slowest!, runs };
}

/** How many settled payments one allocate transaction divided between them. */
export async function paymentsAllocatedBy(sql: Database, allocationTx: string): Promise<number> {
  const [row] = await sql<{ count: string }[]>`
    SELECT count(*) FROM transfers WHERE allocation_tx = ${allocationTx} AND state = 'RECONCILED'`;
  return Number(row?.count ?? 0);
}

/** Payouts made outside the app for `vault`, other than `except`, that the worker began relaying itself since `since`. */
export async function relaysOutsideApp(sql: Database, vault: string, since: Date, except: string): Promise<number> {
  const [row] = await sql<{ relayed: string }[]>`
    SELECT count(DISTINCT t.id) AS relayed FROM transfers t
    JOIN transfer_events e ON e.transfer_id = t.id
    WHERE t.vault = ${vault} AND t.made_outside_app AND t.id <> ${except}
      AND e.to_state = 'DESTINATION_SUBMITTING' AND e.at > ${since}`;
  return Number(row?.relayed ?? 0);
}

/** When the worker last moved any transfer, the clearest sign it is running. */
export async function lastStepAt(sql: Database): Promise<Date | null> {
  const [row] = await sql<{ at: Date | null }[]>`SELECT max(at) AS at FROM transfer_events`;
  return row?.at ?? null;
}
