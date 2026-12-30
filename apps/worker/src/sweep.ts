import type { Database } from "@veltrin/store/database";
import { untrackedInvoices, type InvoiceCursor } from "@veltrin/store/invoices";
import { dropSweep, saveSweep, settleSweep, unsettledSweeps } from "@veltrin/store/sweeps";
import type { Allocator } from "./ports.ts";
import { SUBMISSION_VALID_MS } from "./step.ts";
import type { Log } from "./worker.ts";

/** How often the worker looks at invoice addresses no transfer is paying. */
export const SWEEP_MS = 60_000;
const SWEEP_LIMIT = 200;
/**
 * The least USDC, in Stellar units, an untracked invoice address must hold before the keeper pays a
 * fee to sweep it: 0.10 USDC. Less waits there until more arrives, and anyone can call `allocate` on it,
 * so a stroop sent to every address can't make the keeper pay a fee each.
 */
export const SWEEP_MINIMUM = 1_000_000n;
/** A sweep the node no longer knows about is forgotten this long after it could have landed. */
const FORGET_UNKNOWN_MS = 24 * 3_600_000;

export interface Sweep {
  /** How many allocations it sent. */
  sent: number;
  /** Where the next sweep starts, or null to start again from the oldest invoice. */
  next: InvoiceCursor | null;
}

/**
 * Applies the owner's rule to any invoice address that holds USDC Veltrin didn't follow in, such
 * as a straight USDC transfer, a payment the payer never reported or a mint somebody else delivered.
 * Allocation sweeps the address's whole balance, so a second worker sweeping the same address finds
 * nothing to move. Each sweep is saved before it is sent and settled once it lands, which is what
 * lets the invoice count the payment. Each pass reads one page of invoices after `after`, so over
 * successive passes every invoice is read however many there are.
 */
export async function sweepOnce(
  sql: Database,
  allocator: Allocator,
  log: Log,
  after: InvoiceCursor | null = null,
  limit = SWEEP_LIMIT,
  now = Date.now(),
): Promise<Sweep> {
  const waiting = await settleSent(sql, allocator, log, now);
  const page = await untrackedInvoices(sql, limit, after);
  let sent = 0;
  for (const { id, vault, invoice, collection } of page) {
    if (waiting.has(id)) continue;
    try {
      if (!(await allocator.hasFunds(collection, SWEEP_MINIMUM))) continue;
      const allocation = await allocator.prepare(vault, invoice);
      if (allocation.hash) await saveSweep(sql, { tx: allocation.hash, invoiceId: id, validUntil: allocation.validUntil ?? new Date(Date.now() + SUBMISSION_VALID_MS) });
      await allocation.send();
      sent++;
      log("allocated an untracked payment", { invoice: id, collection, tx: allocation.hash });
    } catch (error) {
      log("untracked payment not allocated", { invoice: id, collection, problem: error instanceof Error ? error.message.split("\n")[0]! : String(error) });
    }
  }
  const last = page.at(-1);
  return { sent, next: page.length === limit && last ? { createdAt: last.createdAt, id: last.id } : null };
}

/** Settles every sweep the ledger now shows, and returns the invoices whose sweep may still land. */
async function settleSent(sql: Database, allocator: Allocator, log: Log, now: number): Promise<Set<string>> {
  const waiting = new Set<string>();
  for (const sweep of await unsettledSweeps(sql)) {
    try {
      const finding = await allocator.lookUp(sweep.tx, sweep.sentAt, sweep.validUntil);
      if (finding === "confirmed") {
        const split = await allocator.read(sweep.tx, sweep.invoice);
        await settleSweep(sql, sweep.tx, split ?? { received: 0n, repaid: 0n, reserved: 0n, released: 0n });
        log("untracked payment allocated", { invoice: sweep.invoiceId, tx: sweep.tx, received: (split?.received ?? 0n).toString() });
      } else if (finding === "failed" || finding === "expired" || (finding === "unknown" && now > sweep.validUntil.getTime() + FORGET_UNKNOWN_MS)) {
        await dropSweep(sql, sweep.tx);
      } else {
        waiting.add(sweep.invoiceId);
      }
    } catch (error) {
      waiting.add(sweep.invoiceId);
      log("untracked payment not checked", { invoice: sweep.invoiceId, tx: sweep.tx, problem: error instanceof Error ? error.message.split("\n")[0]! : String(error) });
    }
  }
  return waiting;
}
