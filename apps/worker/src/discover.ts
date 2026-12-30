import type { FoundBurn } from "@veltrin/chains/payment";
import { STELLAR } from "@veltrin/chains/network";
import { readCursor, saveCursor } from "@veltrin/store/chain-activity";
import type { Database } from "@veltrin/store/database";
import { invoicesPaidInto } from "@veltrin/store/invoices";
import { ConflictError, register } from "@veltrin/store/transfers";
import type { Log } from "./worker.ts";

/** How often the worker looks for payments nobody reported. */
export const DISCOVER_MS = 60_000;
/** The widest range of blocks asked for at once, which every registry RPC's logs allow through one of its two providers. */
const RANGE = 10_000n;
/** Ranges read on one chain in a pass, so catching up after an outage can't hold up the other chains. */
const RANGES_PER_PASS = 5;
/** Blocks left for the next pass, so a short reorg can't leave a payment behind that never happened. */
const UNSETTLED_BLOCKS = 20n;
/**
 * The least USDC, in CCTP units, an unreported burn must carry before the worker pays the fee to mint
 * it: 0.10 USDC, as for a sweep. A payer who reports a smaller one still gets it delivered.
 */
export const DISCOVER_MINIMUM = 100_000n;

/** One chain payers burn on, as the worker reads it. */
export interface BurnSource {
  key: string;
  /** Circle's CCTP domain. */
  domain: number;
  height(): Promise<bigint>;
  /** Every burn into a Stellar address between two blocks, both included. */
  burns(fromBlock: bigint, toBlock: bigint): Promise<FoundBurn[]>;
}

/**
 * Finds payments into invoices that nobody told Veltrin about, from the burns Circle's messenger logged.
 * Circle doesn't deliver to Stellar itself, so without this a payment whose payer closed the page
 * before reporting it would never be minted. Each chain is read once from a saved block on, and a
 * payment found twice, or reported as well, is still followed once.
 */
export async function discoverOnce(sql: Database, sources: readonly BurnSource[], log: Log): Promise<void> {
  await Promise.all(
    sources.map(async (source) => {
      try {
        await readChain(sql, source, log);
      } catch (error) {
        log("payments not looked for", { chain: source.key, problem: error instanceof Error ? error.message.split("\n")[0]! : String(error) });
      }
    }),
  );
}

async function readChain(sql: Database, source: BurnSource, log: Log): Promise<void> {
  const cursor = `burns:${source.key}`;
  const newest = (await source.height()) - UNSETTLED_BLOCKS;
  const saved = await readCursor(sql, cursor);
  let from = saved === null ? newest - RANGE + 1n : BigInt(saved) + 1n;
  for (let range = 0; range < RANGES_PER_PASS && from <= newest; range++) {
    const to = from + RANGE - 1n < newest ? from + RANGE - 1n : newest;
    await followUnreported(sql, source, await source.burns(from, to), log);
    await saveCursor(sql, { source: cursor, position: to.toString() });
    from = to + 1n;
  }
}

async function followUnreported(sql: Database, { key, domain }: BurnSource, burns: FoundBurn[], log: Log): Promise<void> {
  const worthMinting = burns.filter(({ amount }) => amount >= DISCOVER_MINIMUM);
  if (worthMinting.length === 0) return;
  const invoices = new Map((await invoicesPaidInto(sql, worthMinting.map(({ recipient }) => recipient))).map((invoice) => [invoice.collection, invoice]));
  for (const { tx, recipient, amount, speed } of worthMinting) {
    const paid = invoices.get(recipient);
    if (!paid) continue;
    try {
      const transfer = await register(sql, {
        direction: "in",
        speed,
        sourceDomain: domain,
        destinationDomain: STELLAR.domain,
        sourceTx: tx.toLowerCase(),
        sourceValidUntil: null,
        vault: paid.vault,
        recipient,
        invoice: paid.invoice,
        amount,
      });
      if (transfer.state === "SOURCE_SUBMITTING") log("found a payment", { id: transfer.id, invoice: paid.id, chain: key, tx });
    } catch (error) {
      // One transaction may burn twice into one invoice. Only the first is followed, and it mustn't stop the search.
      if (!(error instanceof ConflictError)) throw error;
      log("second burn into one invoice not followed", { invoice: paid.id, chain: key, tx });
    }
  }
}
