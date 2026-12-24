import { SETTLED } from "@veltrin/domain/transfer";
import type { Database } from "./database.ts";

export interface NewInvoice {
  id: string;
  vault: string;
  invoice: Uint8Array;
  collection: string;
  /** CCTP units. */
  amount: bigint;
  title: string;
  dueOn: string | null;
}

export interface Invoice extends NewInvoice {
  createdAt: Date;
}

type Row = Record<string, unknown>;

function toInvoice(row: Row): Invoice {
  return {
    id: row.id as string,
    vault: row.vault as string,
    invoice: row.invoice as Uint8Array,
    collection: row.collection as string,
    amount: BigInt(row.amount as string),
    title: row.title as string,
    dueOn: row.due_on === null ? null : (row.due_on as Date).toISOString().slice(0, 10),
    createdAt: row.created_at as Date,
  };
}

export async function createInvoice(sql: Database, input: NewInvoice): Promise<Invoice> {
  const [row] = await sql<Row[]>`
    INSERT INTO invoices ${sql({
      id: input.id,
      vault: input.vault,
      invoice: input.invoice,
      collection: input.collection,
      amount: input.amount.toString(),
      title: input.title,
      due_on: input.dueOn,
    })}
    RETURNING *`;
  return toInvoice(row!);
}

export async function findInvoice(sql: Database, id: string): Promise<Invoice | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM invoices WHERE id = ${id}`;
  return row && toInvoice(row);
}

export async function findInvoiceByKey(sql: Database, invoice: Uint8Array): Promise<Invoice | undefined> {
  const [row] = await sql<Row[]>`SELECT * FROM invoices WHERE invoice = ${invoice}`;
  return row && toInvoice(row);
}

export async function listInvoices(sql: Database, vault: string, limit: number): Promise<Invoice[]> {
  const rows = await sql<Row[]>`SELECT * FROM invoices WHERE vault = ${vault} ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toInvoice);
}

/** Where a page of invoices ended, so the next page starts after it. */
export interface InvoiceCursor {
  createdAt: Date;
  id: string;
}

/**
 * Invoices whose address no unsettled transfer is paying, oldest first, starting after `after`.
 * Ordering uses milliseconds, the precision a cursor's Date carries back, so no row is read twice.
 * Money that reaches one of them came in without Veltrin following it, so nothing else will apply
 * the owner's rule to it.
 */
export async function untrackedInvoices(sql: Database, limit: number, after: InvoiceCursor | null = null): Promise<Invoice[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM invoices
    WHERE NOT EXISTS (
      SELECT 1 FROM transfers
      WHERE transfers.recipient = invoices.collection AND transfers.state <> ALL (${[...SETTLED]})
    )
    ${after ? sql`AND (date_trunc('milliseconds', created_at), id) > (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``}
    ORDER BY date_trunc('milliseconds', created_at), id
    LIMIT ${limit}`;
  return rows.map(toInvoice);
}

/**
 * Reserves a demo payment unless it would take the last day's total past `dailyCap`. Returns the
 * reservation's id, or null when the cap is reached.
 */
export async function reserveDemoPayment(sql: Database, invoiceId: string, amount: bigint, dailyCap: bigint): Promise<string | null> {
  return sql.begin(async (tx) => {
    // One reservation at a time, so two requests can't both pass the cap.
    await tx`SELECT pg_advisory_xact_lock(hashtext('demo_payments'))`;
    const [row] = await tx<{ spent: string | null }[]>`
      SELECT sum(amount) AS spent FROM demo_payments WHERE created_at > now() - interval '1 day'`;
    if (BigInt(row?.spent ?? "0") + amount > dailyCap) return null;
    const [reserved] = await tx<{ id: string }[]>`
      INSERT INTO demo_payments (invoice_id, amount) VALUES (${invoiceId}, ${amount.toString()}) RETURNING id`;
    return reserved!.id;
  });
}

export async function confirmDemoPayment(sql: Database, id: string, sourceTx: string): Promise<void> {
  await sql`UPDATE demo_payments SET source_tx = ${sourceTx} WHERE id = ${id}`;
}

/** Frees a reservation whose burn was never sent. */
export async function releaseDemoPayment(sql: Database, id: string): Promise<void> {
  await sql`DELETE FROM demo_payments WHERE id = ${id} AND source_tx IS NULL`;
}

export async function demoSpentToday(sql: Database): Promise<bigint> {
  const [row] = await sql<{ spent: string | null }[]>`
    SELECT sum(amount) AS spent FROM demo_payments WHERE created_at > now() - interval '1 day'`;
  return BigInt(row?.spent ?? "0");
}
