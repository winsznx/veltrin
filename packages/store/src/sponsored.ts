import { createHash } from "node:crypto";
import type { TransactionSql } from "postgres";
import type { Database } from "./database.ts";

/** What the fee account may spend and how often, over rolling windows. Fees are in stroops. */
export interface SponsorCaps {
  perDay: bigint;
  perHour: number;
  perContractPerHour: number;
}

export type SponsorRefusal = "day" | "hour" | "contract";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Which cap a transaction like this one would pass now, if any. Books nothing. */
export async function sponsorshipFull(
  sql: Database | TransactionSql,
  entry: { contract: string; maxFee: bigint },
  caps: SponsorCaps,
  now: Date,
): Promise<SponsorRefusal | null> {
  const hourAgo = new Date(now.getTime() - HOUR_MS);
  const [row] = await sql<{ spent: string | null; hour: string; contract: string }[]>`
    SELECT sum(coalesce(charged, max_fee)) AS spent,
           count(*) FILTER (WHERE sent_at > ${hourAgo}) AS hour,
           count(*) FILTER (WHERE sent_at > ${hourAgo} AND contract = ${entry.contract}) AS contract
    FROM sponsored WHERE sent_at > ${new Date(now.getTime() - DAY_MS)}`;
  if (BigInt(row?.spent ?? "0") + entry.maxFee > caps.perDay) return "day";
  if (Number(row?.hour ?? 0) >= caps.perHour) return "hour";
  if (Number(row?.contract ?? 0) >= caps.perContractPerHour) return "contract";
  return null;
}

/**
 * Books a transaction at its most it may cost, with the contract it creates if it's a deployment,
 * unless that would take the last day's fees past the cap, or the last hour's count past the cap for
 * all contracts or for this one. Returns what's full.
 */
export async function reserveSponsorship(
  sql: Database,
  entry: { hash: string; contract: string; maxFee: bigint; validUntil: Date; deployed?: string; request?: string },
  caps: SponsorCaps,
  now: Date,
): Promise<SponsorRefusal | null> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('sponsored'))`;
    const full = await sponsorshipFull(tx, entry, caps, now);
    if (full) return full;
    await tx`
      INSERT INTO sponsored (hash, contract, max_fee, sent_at, valid_until, deployed, request)
      VALUES (${entry.hash}, ${entry.contract}, ${entry.maxFee.toString()}, ${now}, ${entry.validUntil}, ${entry.deployed ?? null}, ${entry.request ?? null})`;
    return null;
  });
}

/**
 * Records what the ledger charged a sponsored transaction, which then counts in place of its most. A
 * deployment that landed and failed created nothing, so its contract is no longer named as the relay's.
 */
export async function settleSponsorship(sql: Database, hash: string, { charged, succeeded }: { charged: bigint; succeeded: boolean }, now: Date): Promise<void> {
  await sql`
    UPDATE sponsored SET charged = ${charged.toString()}, settled_at = ${now}, deployed = CASE WHEN ${succeeded} THEN deployed END
    WHERE hash = ${hash}`;
}

/** Forgets a booking the network never accepted, since it cost nothing. */
export async function releaseSponsorship(sql: Database, hash: string): Promise<void> {
  await sql`DELETE FROM sponsored WHERE hash = ${hash} AND charged IS NULL`;
}

/**
 * Bookings of the last day that aren't settled though their transaction's time bound has passed. A
 * booking from before the bound was saved had a minute. An older one counts toward no cap any more.
 */
export async function unresolvedSponsorships(sql: Database, now: Date): Promise<{ hash: string; sentAt: Date; validUntil: Date }[]> {
  const rows = await sql<{ hash: string; sent_at: Date; until: Date }[]>`
    SELECT hash, sent_at, coalesce(valid_until, sent_at + interval '1 minute') AS until
    FROM sponsored
    WHERE charged IS NULL AND sent_at > ${new Date(now.getTime() - DAY_MS)} AND coalesce(valid_until, sent_at + interval '1 minute') < ${now}
    ORDER BY sent_at`;
  return rows.map((row) => ({ hash: row.hash, sentAt: row.sent_at, validUntil: row.until }));
}

/** Fees booked or charged over the last day, in stroops, and how many transactions they were for. */
export async function sponsoredToday(sql: Database, now: Date): Promise<{ stroops: bigint; count: number }> {
  const [row] = await sql<{ spent: string | null; count: string }[]>`
    SELECT sum(coalesce(charged, max_fee)) AS spent, count(*) AS count
    FROM sponsored WHERE sent_at > ${new Date(now.getTime() - DAY_MS)}`;
  return { stroops: BigInt(row?.spent ?? "0"), count: Number(row?.count ?? 0) };
}

/** What a relayed request is booked under: a digest of its host function and signed auth entries, each base64 XDR. */
export const requestDigest = (func: string, auth: readonly string[]): string => createHash("sha256").update([func, ...auth].join("\n")).digest("hex");

/** The hash of the transaction the fee relay last booked for a request, or null if it never got as far as sending one. */
export async function transactionFor(sql: Database, request: string): Promise<string | null> {
  const [row] = await sql<{ hash: string }[]>`SELECT hash FROM sponsored WHERE request = ${request} ORDER BY sent_at DESC LIMIT 1`;
  return row?.hash ?? null;
}

/**
 * The transactions Veltrin's fee relay sent to deploy `contract` and hasn't seen fail, oldest first. At most one of them
 * created it, and only the network can say which.
 */
export async function deploymentsOf(sql: Database, contract: string): Promise<string[]> {
  const rows = await sql<{ hash: string }[]>`SELECT hash FROM sponsored WHERE deployed = ${contract} ORDER BY sent_at, hash`;
  return rows.map(({ hash }) => hash);
}

/** Whether Veltrin's fee relay deployed `contract`: a booked deployment the ledger ran and charged for. One still unanswered doesn't count yet. */
export async function deployedBySponsor(sql: Database, contract: string): Promise<boolean> {
  const [row] = await sql<{ found: boolean }[]>`SELECT EXISTS (SELECT 1 FROM sponsored WHERE deployed = ${contract} AND charged IS NOT NULL) AS found`;
  return row?.found ?? false;
}
