import type { Database } from "./database.ts";

export interface SentSweep {
  tx: string;
  invoiceId: string;
  vault: string;
  invoice: Uint8Array;
  sentAt: Date;
  validUntil: Date;
}

/** What one allocation moved, in Stellar USDC units. */
export interface SweptSplit {
  received: bigint;
  repaid: bigint;
  reserved: bigint;
  released: bigint;
}

type Row = Record<string, unknown>;

/** Records an allocation the worker is about to send for an invoice. Saving it again changes nothing. */
export async function saveSweep(sql: Database, sweep: { tx: string; invoiceId: string; validUntil: Date }): Promise<void> {
  await sql`
    INSERT INTO sweeps (tx, invoice_id, valid_until) VALUES (${sweep.tx}, ${sweep.invoiceId}, ${sweep.validUntil})
    ON CONFLICT (tx) DO NOTHING`;
}

/** Sweeps sent but not yet settled, oldest first. */
export async function unsettledSweeps(sql: Database): Promise<SentSweep[]> {
  const rows = await sql<Row[]>`
    SELECT s.tx, s.invoice_id, s.sent_at, s.valid_until, i.vault, i.invoice
    FROM sweeps s JOIN invoices i ON i.id = s.invoice_id
    WHERE s.settled_at IS NULL
    ORDER BY s.sent_at`;
  return rows.map((row) => ({
    tx: row.tx as string,
    invoiceId: row.invoice_id as string,
    vault: row.vault as string,
    invoice: row.invoice as Uint8Array,
    sentAt: row.sent_at as Date,
    validUntil: row.valid_until as Date,
  }));
}

/** Records what a landed sweep moved. A sweep that landed but moved nothing settles at zero. */
export async function settleSweep(sql: Database, tx: string, split: SweptSplit): Promise<void> {
  await sql`
    UPDATE sweeps SET settled_at = now(), received = ${split.received.toString()}, repaid = ${split.repaid.toString()},
      reserved = ${split.reserved.toString()}, released = ${split.released.toString()}
    WHERE tx = ${tx} AND settled_at IS NULL`;
}

/** Forgets a sweep the ledger proved never landed, so the next sweep may try the address again. */
export async function dropSweep(sql: Database, tx: string): Promise<void> {
  await sql`DELETE FROM sweeps WHERE tx = ${tx} AND settled_at IS NULL`;
}

/** What landed sweeps collected for an invoice, in Stellar USDC units. */
export async function sweptInto(sql: Database, invoiceId: string): Promise<bigint> {
  const [row] = await sql<{ swept: string | null }[]>`
    SELECT sum(received) AS swept FROM sweeps WHERE invoice_id = ${invoiceId} AND settled_at IS NOT NULL`;
  return BigInt(row?.swept ?? 0);
}
