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
  /** When its address was first seen open on chain. Until then the vault's list leaves it out. */
  listedAt: Date | null;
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
    listedAt: row.listed_at as Date | null,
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

/** The invoices whose addresses are among `collections`, opened or not. */
export async function invoicesPaidInto(sql: Database, collections: string[]): Promise<Invoice[]> {
  const rows = await sql<Row[]>`SELECT * FROM invoices WHERE collection = ANY (${collections})`;
  return rows.map(toInvoice);
}

/** A vault's invoices whose address the owner opened, newest first. */
export async function listInvoices(sql: Database, vault: string, limit: number): Promise<Invoice[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM invoices WHERE vault = ${vault} AND listed_at IS NOT NULL ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map(toInvoice);
}

/** Lists an invoice once its address is seen open on chain. Listing it again changes nothing. */
export async function markListed(sql: Database, id: string): Promise<void> {
  await sql`UPDATE invoices SET listed_at = now() WHERE id = ${id} AND listed_at IS NULL`;
}

/**
 * Up to `limit` unlisted invoices older than `ageMs` that no transfer or sweep has paid, in random order,
 * so a few that turn out to need keeping can't stand in front of the rest for good.
 */
export async function staleUnlistedInvoices(sql: Database, ageMs: number, limit: number): Promise<Invoice[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM invoices
    WHERE listed_at IS NULL AND created_at < now() - ${ageMs / 1000} * interval '1 second'
      AND NOT EXISTS (SELECT 1 FROM transfers WHERE transfers.recipient = invoices.collection)
      AND NOT EXISTS (SELECT 1 FROM sweeps WHERE sweeps.invoice_id = invoices.id)
    ORDER BY random()
    LIMIT ${limit}`;
  return rows.map(toInvoice);
}

/** Forgets one unlisted invoice that no transfer or sweep has paid. One listed or paid since is kept. */
export async function forgetUnpaidInvoice(sql: Database, id: string): Promise<void> {
  await sql`
    DELETE FROM invoices
    WHERE id = ${id} AND listed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM transfers WHERE transfers.recipient = invoices.collection)
      AND NOT EXISTS (SELECT 1 FROM sweeps WHERE sweeps.invoice_id = invoices.id)`;
}

/** Where a page of invoices ended, so the next page starts after it. */
export interface InvoiceCursor {
  createdAt: Date;
  id: string;
}

const startingAfter = (sql: Database, after: InvoiceCursor | null) =>
  after ? sql`AND (date_trunc('milliseconds', created_at), id) > (${after.createdAt}::timestamptz, ${after.id}::uuid)` : sql``;

/** Every listed invoice, oldest first, starting after `after`. Ordered as `untrackedInvoices` is. */
export async function listedInvoices(sql: Database, limit: number, after: InvoiceCursor | null = null): Promise<Invoice[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM invoices WHERE listed_at IS NOT NULL ${startingAfter(sql, after)}
    ORDER BY date_trunc('milliseconds', created_at), id
    LIMIT ${limit}`;
  return rows.map(toInvoice);
}

/**
 * Listed invoices whose address no unsettled transfer is paying, oldest first, starting after `after`.
 * Ordering uses milliseconds, the precision a cursor's Date carries back, so no row is read twice.
 * Money that reaches one of them came in without Veltrin following it, so nothing else will apply
 * the owner's rule to it.
 */
export async function untrackedInvoices(sql: Database, limit: number, after: InvoiceCursor | null = null): Promise<Invoice[]> {
  const rows = await sql<Row[]>`
    SELECT * FROM invoices
    WHERE listed_at IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM transfers
      WHERE transfers.recipient = invoices.collection AND transfers.state <> ALL (${[...SETTLED]})
    )
    ${startingAfter(sql, after)}
    ORDER BY date_trunc('milliseconds', created_at), id
    LIMIT ${limit}`;
  return rows.map(toInvoice);
}

export interface DemoCaps {
  /** The most the demo payer sends in a day, to everyone. */
  perDay: bigint;
  /** The most the demo payer sends in a day to the vault behind any one invoice. */
  perVault: bigint;
}

export type DemoReservation = { reserved: string } | { full: "day" } | { full: "vault"; vaultLeft: bigint };

/** Reserves a demo payment unless it would take the last day's total, or the invoice's vault's, past its cap. */
export async function reserveDemoPayment(sql: Database, invoiceId: string, amount: bigint, caps: DemoCaps): Promise<DemoReservation> {
  return sql.begin(async (tx) => {
    // One reservation at a time, so two requests can't both pass a cap.
    await tx`SELECT pg_advisory_xact_lock(hashtext('demo_payments'))`;
    const [row] = await tx<{ spent: string | null; vault_spent: string | null }[]>`
      SELECT sum(d.amount) AS spent,
             sum(d.amount) FILTER (WHERE i.vault = (SELECT vault FROM invoices WHERE id = ${invoiceId})) AS vault_spent
      FROM demo_payments d JOIN invoices i ON i.id = d.invoice_id
      WHERE d.created_at > now() - interval '1 day'`;
    if (BigInt(row?.spent ?? "0") + amount > caps.perDay) return { full: "day" };
    const vaultSpent = BigInt(row?.vault_spent ?? "0");
    if (vaultSpent + amount > caps.perVault) return { full: "vault", vaultLeft: vaultSpent < caps.perVault ? caps.perVault - vaultSpent : 0n };
    const [reserved] = await tx<{ id: string }[]>`
      INSERT INTO demo_payments (invoice_id, amount) VALUES (${invoiceId}, ${amount.toString()}) RETURNING id`;
    return { reserved: reserved!.id };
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
