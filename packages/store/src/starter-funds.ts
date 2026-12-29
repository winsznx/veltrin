import type { Database } from "./database.ts";

/** How much starter XLM may go out, in stroops. */
export interface StarterCaps {
  /** The most sent over the last day, to every account together. */
  perDay: bigint;
  /** What the fee account must still hold once every booked send has gone, so relay fees never run dry. */
  floor: bigint;
}

/** One account's starter XLM, from booking to the ledger. */
export interface StarterSend {
  account: string;
  /** XLM in stroops. */
  amount: bigint;
  bookedAt: Date;
  /** Its transaction, once built. Nothing is sent before this is saved. */
  tx: string | null;
  validUntil: Date | null;
  ledger: number | null;
  /** The network fee the ledger charged, in stroops. */
  fee: bigint | null;
  landedAt: Date | null;
}

export type StarterBooking = { booked: StarterSend } | { existing: StarterSend } | { full: "day"; sentToday: bigint } | { low: "floor"; balance: bigint; pending: bigint };

interface Row {
  account: string;
  amount: string;
  booked_at: Date;
  tx: string | null;
  valid_until: Date | null;
  ledger: number | null;
  fee: string | null;
  landed_at: Date | null;
}

const toSend = (row: Row): StarterSend => ({
  account: row.account,
  amount: BigInt(row.amount),
  bookedAt: row.booked_at,
  tx: row.tx,
  validUntil: row.valid_until,
  ledger: row.ledger,
  fee: row.fee === null ? null : BigInt(row.fee),
  landedAt: row.landed_at,
});

const DAY_MS = 24 * 3_600_000;

/**
 * Books `amount` for `account` unless it already has a booking, the last day's sends would pass the
 * cap, or the fee account would fall below the floor. `balance` is the fee account's XLM as read at
 * `balanceReadAt`: every send not yet landed by then still has to come out of it.
 */
export async function bookStarterSend(
  sql: Database,
  entry: { account: string; amount: bigint; balance: bigint; balanceReadAt: Date },
  caps: StarterCaps,
  now: Date,
): Promise<StarterBooking> {
  return sql.begin(async (tx) => {
    // One booking at a time, so two tabs can't both pass a cap or both book one account.
    await tx`SELECT pg_advisory_xact_lock(hashtext('starter_funds'))`;
    const [existing] = await tx<Row[]>`SELECT * FROM starter_funds WHERE account = ${entry.account}`;
    if (existing) return { existing: toSend(existing) };
    const [row] = await tx<{ day: string | null; pending: string | null }[]>`
      SELECT sum(amount) FILTER (WHERE booked_at > ${new Date(now.getTime() - DAY_MS)}) AS day,
             sum(amount) FILTER (WHERE landed_at IS NULL OR landed_at > ${entry.balanceReadAt}) AS pending
      FROM starter_funds`;
    const sentToday = BigInt(row?.day ?? "0");
    if (sentToday + entry.amount > caps.perDay) return { full: "day", sentToday };
    const pending = BigInt(row?.pending ?? "0");
    if (entry.balance - pending - entry.amount < caps.floor) return { low: "floor", balance: entry.balance, pending };
    const [booked] = await tx<Row[]>`
      INSERT INTO starter_funds (account, amount, booked_at)
      VALUES (${entry.account}, ${entry.amount.toString()}, ${now})
      RETURNING *`;
    return { booked: toSend(booked!) };
  });
}

/** Saves the transaction a booking is about to send. Refuses if the booking is gone or already has one. */
export async function noteStarterTransaction(sql: Database, account: string, hash: string, validUntil: Date): Promise<boolean> {
  const updated = await sql`
    UPDATE starter_funds SET tx = ${hash}, valid_until = ${validUntil}
    WHERE account = ${account} AND tx IS NULL`;
  return updated.count === 1;
}

/** Records that the ledger has the send, with what it charged. */
export async function settleStarterSend(sql: Database, account: string, landed: { ledger: number; fee: bigint }, now: Date): Promise<StarterSend | null> {
  const [row] = await sql<Row[]>`
    UPDATE starter_funds SET ledger = ${landed.ledger}, fee = ${landed.fee.toString()}, landed_at = ${now}
    WHERE account = ${account} AND tx IS NOT NULL
    RETURNING *`;
  return row ? toSend(row) : null;
}

/**
 * Forgets a booking whose XLM never reached the ledger, so the account can be sent to again. It names
 * the transaction it knows of, or null for one never built, so a send that started since is kept.
 */
export async function releaseStarterSend(sql: Database, account: string, tx: string | null): Promise<void> {
  await sql`DELETE FROM starter_funds WHERE account = ${account} AND landed_at IS NULL AND tx IS NOT DISTINCT FROM ${tx}`;
}

export async function findStarterSend(sql: Database, account: string): Promise<StarterSend | null> {
  const [row] = await sql<Row[]>`SELECT * FROM starter_funds WHERE account = ${account}`;
  return row ? toSend(row) : null;
}

/** XLM booked over the last day, in stroops, and for how many accounts. */
export async function starterSentToday(sql: Database, now: Date): Promise<{ amount: bigint; accounts: number }> {
  const [row] = await sql<{ amount: string | null; accounts: string }[]>`
    SELECT sum(amount) AS amount, count(*) AS accounts
    FROM starter_funds WHERE booked_at > ${new Date(now.getTime() - DAY_MS)}`;
  return { amount: BigInt(row?.amount ?? "0"), accounts: Number(row?.accounts ?? 0) };
}
