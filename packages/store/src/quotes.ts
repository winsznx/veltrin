import type { Database } from "./database.ts";
import { toJson } from "./json.ts";

export interface NewQuote {
  vault: string;
  owner: string;
  recipient: string;
  net: bigint;
  body: Record<string, unknown>;
  validUntil: Date;
}

export interface Quote extends NewQuote {
  id: string;
  chosenPlan: string | null;
  transaction: string | null;
  transactionHash: string | null;
  usedAt: Date | null;
  transferId: string | null;
}

type Row = Record<string, unknown>;

const toQuote = (row: Row): Quote => ({
  id: row.id as string,
  vault: row.vault as string,
  owner: row.owner as string,
  recipient: row.recipient as string,
  net: BigInt(row.net as string),
  body: row.body as Record<string, unknown>,
  validUntil: row.valid_until as Date,
  chosenPlan: row.chosen_plan as string | null,
  transaction: row.transaction as string | null,
  transactionHash: row.transaction_hash as string | null,
  usedAt: row.used_at as Date | null,
  transferId: row.transfer_id as string | null,
});

export async function saveQuote(sql: Database, quote: NewQuote): Promise<Quote> {
  const [row] = await sql<Row[]>`
    INSERT INTO quotes (vault, owner, recipient, net, body, valid_until)
    VALUES (${quote.vault}, ${quote.owner}, ${quote.recipient}, ${quote.net.toString()},
            ${sql.json(toJson(quote.body))}, ${quote.validUntil})
    RETURNING *`;
  return toQuote(row!);
}

export async function findQuote(sql: Database, id: string): Promise<Quote | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM quotes WHERE id = ${id}`;
  return row && toQuote(row);
}

/**
 * Fixes the quote to one plan and its transaction. Returns false if a plan was already chosen or the
 * quote expired by `at`. The caller's clock decides expiry, so it agrees with the checks it made itself.
 */
export async function choosePlan(
  sql: Database,
  id: string,
  plan: string,
  transaction: string,
  hash: string,
  at: Date,
): Promise<boolean> {
  const { count } = await sql`
    UPDATE quotes SET chosen_plan = ${plan}, transaction = ${transaction}, transaction_hash = ${hash}
    WHERE id = ${id} AND chosen_plan IS NULL AND valid_until > ${at}`;
  return count === 1;
}

/** Marks the quote used for exactly this transaction. Returns false if it was used, changed or expired by `at`. */
export async function useQuote(sql: Database, id: string, hash: string, at: Date): Promise<boolean> {
  const { count } = await sql`
    UPDATE quotes SET used_at = ${at}
    WHERE id = ${id} AND transaction_hash = ${hash} AND used_at IS NULL AND valid_until > ${at}`;
  return count === 1;
}

export async function linkTransfer(sql: Database, id: string, transferId: string): Promise<void> {
  await sql`UPDATE quotes SET transfer_id = ${transferId} WHERE id = ${id}`;
}
