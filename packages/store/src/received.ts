import type { Database } from "./database.ts";
import type { Invoice } from "./invoices.ts";

/**
 * What an invoice's address has received, in Stellar USDC units, with every payment counted once.
 * Each allocation reports everything it took from the address, so those add up as they are, whether
 * the worker's transfer, its sweep or somebody else sent it. A followed payment adds its own amount
 * only while no allocation that ran after it landed is known, since one that did holds it already.
 */
export async function receivedInto(sql: Database, { id, vault, invoice }: Pick<Invoice, "id" | "vault" | "invoice">): Promise<bigint> {
  const [row] = await sql<{ received: string }[]>`
    WITH landed AS (
      SELECT tx, max(received) AS received, max(position) AS position FROM (
        SELECT tx, received, position FROM allocations WHERE invoice = ${invoice}
        UNION ALL
        SELECT tx, received, position FROM sweeps WHERE invoice_id = ${id} AND settled_at IS NOT NULL
        UNION ALL
        SELECT tx_hash, (data->>'received')::numeric, split_part(id, '-', 1)::bigint FROM vault_events
        WHERE vault = ${vault} AND name = 'allocated' AND topics->>1 = ${Buffer.from(invoice).toString("hex")}
      ) AS known GROUP BY tx
    )
    SELECT (SELECT coalesce(sum(received), 0) FROM landed) + (
      SELECT coalesce(sum(t.delivered), 0) * 10 FROM transfers t
      WHERE t.invoice = ${invoice} AND t.direction = 'in' AND NOT EXISTS (
        SELECT 1 FROM landed WHERE landed.tx = t.allocation_tx OR landed.position > t.delivered_position
      )
    ) AS received`;
  return BigInt(row!.received);
}
