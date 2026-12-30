import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { StrKey } from "@stellar/stellar-sdk";
import type { FoundBurn } from "@veltrin/chains/payment";
import { readCursor } from "@veltrin/store/chain-activity";
import type { Database } from "@veltrin/store/database";
import { createInvoice, type Invoice } from "@veltrin/store/invoices";
import { temporaryDatabase } from "@veltrin/store/testing";
import { listByInvoice, register } from "@veltrin/store/transfers";
import { DISCOVER_MINIMUM, discoverOnce, type BurnSource } from "./discover.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE transfers, transfer_events, invoices, chain_cursors CASCADE`);

function invoice(): Promise<Invoice> {
  return createInvoice(sql, { id: randomUUID(), vault: "vault", invoice: randomBytes(32), collection: StrKey.encodeContract(randomBytes(32)), amount: 1_000_000n, title: "Design work", dueOn: null });
}

const burnInto = (recipient: string, changes: Partial<FoundBurn> = {}): FoundBurn => ({ tx: `0x${randomBytes(32).toString("hex")}`, recipient, amount: 1_000_100n, speed: "fast", ...changes });

/** Base at `height`, with each burn at its block, recording the ranges it was asked for. */
function chainAt(height: bigint, burns: [block: bigint, burn: FoundBurn][] = []) {
  const asked: [bigint, bigint][] = [];
  const chain = { height };
  const source: BurnSource = {
    key: "base-sepolia",
    domain: 6,
    height: async () => chain.height,
    burns: async (from, to) => {
      asked.push([from, to]);
      return burns.filter(([block]) => block >= from && block <= to).map(([, burn]) => burn);
    },
  };
  return { source, asked, chain };
}

test("a payment into an invoice that nobody reported is found and followed", async () => {
  // #given a burn into an invoice's address, and one into an address Veltrin doesn't know
  const paid = await invoice();
  const burn = burnInto(paid.collection);
  const { source } = chainAt(50_000n, [[49_000n, burn], [49_001n, burnInto(StrKey.encodeContract(randomBytes(32)))]]);

  // #when the worker looks for payments
  await discoverOnce(sql, [source], () => {});

  // #then the invoice has that one payment on its way
  const followed = await listByInvoice(sql, paid.invoice);
  assert.deepEqual(followed.map(({ sourceTx, sourceDomain, amount, state }) => ({ sourceTx, sourceDomain, amount, state })), [{ sourceTx: burn.tx, sourceDomain: 6, amount: burn.amount, state: "SOURCE_SUBMITTING" }]);
});

test("a payment that was also reported is followed once", async () => {
  // #given a burn the payer reported
  const paid = await invoice();
  const burn = burnInto(paid.collection);
  await register(sql, { direction: "in", speed: "fast", sourceDomain: 6, destinationDomain: 27, sourceTx: burn.tx, sourceValidUntil: null, vault: paid.vault, recipient: paid.collection, invoice: paid.invoice, amount: burn.amount });

  // #when the worker finds it too
  await discoverOnce(sql, [chainAt(50_000n, [[49_000n, burn]]).source], () => {});

  // #then there is still one
  assert.equal((await listByInvoice(sql, paid.invoice)).length, 1);
});

test("a transaction that burns twice into one invoice doesn't stop the search", async () => {
  // #given one such transaction, and a later payment into another invoice
  const [twice, other] = [await invoice(), await invoice()];
  const first = burnInto(twice.collection);
  const { source } = chainAt(50_000n, [[49_000n, first], [49_000n, { ...first, amount: 2_000_000n }], [49_001n, burnInto(other.collection)]]);

  // #when the worker looks
  await discoverOnce(sql, [source], () => {});

  // #then both invoices have a payment on its way
  assert.deepEqual([(await listByInvoice(sql, twice.invoice)).length, (await listByInvoice(sql, other.invoice)).length], [1, 1]);
});

test("dust nobody reported is left alone, so it can't make the keeper pay a mint each", async () => {
  // #given a burn a unit under the minimum
  const paid = await invoice();
  await discoverOnce(sql, [chainAt(50_000n, [[49_000n, burnInto(paid.collection, { amount: DISCOVER_MINIMUM - 1n })]]).source], () => {});

  // #then it isn't followed
  assert.deepEqual(await listByInvoice(sql, paid.invoice), []);
});

test("each pass reads on from where the last one stopped, leaving the newest blocks for later", async () => {
  // #given a first pass at block 50,000
  const { source, asked, chain } = chainAt(50_000n);
  await discoverOnce(sql, [source], () => {});

  // #when the chain has moved on by 300 blocks
  chain.height = 50_300n;
  await discoverOnce(sql, [source], () => {});

  // #then no block is read twice or skipped
  assert.deepEqual(asked, [[39_981n, 49_980n], [49_981n, 50_280n]]);
});

test("a worker that was down for long catches up over several passes", async () => {
  // #given a chain 100,000 blocks past where the worker stopped
  const { source, asked, chain } = chainAt(50_000n);
  await discoverOnce(sql, [source], () => {});
  chain.height = 150_000n;
  asked.length = 0;

  // #when it looks once
  await discoverOnce(sql, [source], () => {});

  // #then it reads five ranges and saves where it got to
  assert.deepEqual([asked.length, await readCursor(sql, "burns:base-sepolia")], [5, "99980"]);
});

test("a chain whose RPC fails is tried again from the same block, and the others are still read", async () => {
  // #given Base down and Arbitrum up
  const base = chainAt(50_000n);
  const down: BurnSource = { ...base.source, burns: () => Promise.reject(new Error("rate limited")) };
  const arbitrum = { ...chainAt(9_000n).source, key: "arbitrum-sepolia" };

  // #when the worker looks
  await discoverOnce(sql, [down, arbitrum], () => {});

  // #then only Arbitrum's place moved
  assert.deepEqual([await readCursor(sql, "burns:base-sepolia"), await readCursor(sql, "burns:arbitrum-sepolia")], [null, "8980"]);
});
