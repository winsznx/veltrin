import type { Database } from "@veltrin/store/database";
import { untrackedInvoices } from "@veltrin/store/invoices";
import type { Allocator } from "./ports.ts";
import type { Log } from "./worker.ts";

/** How often the worker looks at invoice addresses no transfer is paying. */
export const SWEEP_MS = 60_000;
const SWEEP_LIMIT = 200;

/**
 * Applies the owner's rule to any invoice address that holds USDC Veltrin didn't follow in, such
 * as a payment the payer never reported or a mint somebody else delivered. Allocation sweeps the
 * address's whole balance, so a second worker sweeping the same address finds nothing to move.
 * Returns how many allocations it sent.
 */
export async function sweepOnce(sql: Database, allocator: Allocator, log: Log): Promise<number> {
  let sent = 0;
  for (const { id, vault, invoice, collection } of await untrackedInvoices(sql, SWEEP_LIMIT)) {
    try {
      if (!(await allocator.hasFunds(collection))) continue;
      const allocation = await allocator.prepare(vault, invoice);
      await allocation.send();
      sent++;
      log("allocated an untracked payment", { invoice: id, collection, tx: allocation.hash });
    } catch (error) {
      log("untracked payment not allocated", { invoice: id, collection, problem: error instanceof Error ? error.message.split("\n")[0]! : String(error) });
    }
  }
  return sent;
}
