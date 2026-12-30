import type { Database } from "@veltrin/store/database";
import { listedInvoices, type Invoice, type InvoiceCursor } from "@veltrin/store/invoices";
import { receivedInto } from "@veltrin/store/received";
import { toCctpUnits } from "@veltrin/chains/vault";
import type { Allocator } from "./ports.ts";
import type { Log } from "./worker.ts";

/** How often the worker looks at a page of invoices' addresses. */
export const KEEP_ALIVE_MS = 15 * 60_000;
const PAGE = 100;
/** Ledgers close about every five seconds. */
const LEDGERS_PER_DAY = 17_280;
/** An address is renewed once it has this long left, back to the 90 days it opened with. */
export const RENEW_WITHIN_LEDGERS = 30 * LEDGERS_PER_DAY;
export const RENEW_TO_LEDGERS = 90 * LEDGERS_PER_DAY;
/** The most contracts one pass restores, and the most it extends, so a pass costs the keeper two transactions at most. */
export const RENEWED_PER_PASS = 10;

/** Contracts' rent on Stellar, as the keeper reads and pays it. */
export interface Rent {
  ledger(): Promise<number>;
  /** The last ledger each contract's instance stays live through: a passed one when it's archived, null when it was never deployed. */
  liveUntil(contracts: string[]): Promise<(number | null)[]>;
  /** Brings archived instances back. Throws if they aren't back or it would cost more than the keeper allows. */
  restore(contracts: string[]): Promise<void>;
  extend(contracts: string[], ledgers: number): Promise<void>;
}

/**
 * Keeps the address of every invoice that can still be paid, or still holds money, from being archived,
 * and the vault that has to sweep it. An address renews itself only when it's swept, so one nobody pays
 * would lapse 90 days after it opened. One archived already is restored here, and an allocation that
 * gets to it first restores it by itself. Each pass reads one page of opened invoices after `after`
 * and returns where the next one starts.
 */
export async function keepAliveOnce(sql: Database, rent: Rent, allocator: Pick<Allocator, "hasFunds">, log: Log, after: InvoiceCursor | null = null, limit = PAGE): Promise<InvoiceCursor | null> {
  const page = await listedInvoices(sql, limit, after);
  const contracts = [...new Set(page.flatMap(({ collection, vault }) => [collection, vault]))];
  const [ledger, live] = await Promise.all([rent.ledger(), contracts.length > 0 ? rent.liveUntil(contracts) : []]);
  const until = new Map(contracts.map((contract, index) => [contract, live[index] ?? null]));
  const isDue = (contract: string): boolean => (until.get(contract) ?? Infinity) - ledger < RENEW_WITHIN_LEDGERS;

  const due = new Set<string>();
  for (const invoice of page) {
    const lapsing = [invoice.collection, invoice.vault].filter(isDue);
    if (lapsing.length > 0 && (await isWanted(sql, allocator, invoice))) lapsing.forEach((contract) => due.add(contract));
  }
  const archived = [...due].filter((contract) => until.get(contract)! < ledger).slice(0, RENEWED_PER_PASS);
  if (archived.length > 0) {
    await rent.restore(archived);
    log("restored archived addresses", { contracts: archived });
  }
  const lapsing = [...due].filter((contract) => archived.includes(contract) || until.get(contract)! >= ledger).slice(0, RENEWED_PER_PASS);
  if (lapsing.length > 0) {
    await rent.extend(lapsing, RENEW_TO_LEDGERS);
    log("renewed addresses", { contracts: lapsing });
  }
  const last = page.at(-1);
  return page.length === limit && last ? { createdAt: last.createdAt, id: last.id } : null;
}

/** An invoice still asking for money, or one paid in full whose address holds some. */
async function isWanted(sql: Database, allocator: Pick<Allocator, "hasFunds">, invoice: Invoice): Promise<boolean> {
  return toCctpUnits(await receivedInto(sql, invoice)) < invoice.amount || allocator.hasFunds(invoice.collection);
}
