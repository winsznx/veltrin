import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Database } from "./database.ts";
import { findPrepared, savePrepared, takePrepared } from "./prepared.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const NOW = new Date("2026-12-25T12:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const prepared = (validUntil = later(120_000)) => ({ hash: randomUUID(), signer: "GOWNER", label: "Repay debt", validUntil });

test("a prepared transaction is found until its signing window closes", async () => {
  // #given a transaction prepared with two minutes to sign
  const entry = prepared();
  await savePrepared(sql, entry, NOW);

  // #when it's looked up inside and after the window
  const found = [await findPrepared(sql, entry.hash, later(60_000)), await findPrepared(sql, entry.hash, later(120_000))];

  // #then only the lookup inside the window finds it
  assert.deepEqual(found.map((row) => row?.label), ["Repay debt", undefined]);
});

test("a prepared transaction is taken once", async () => {
  // #given a prepared transaction
  const entry = prepared();
  await savePrepared(sql, entry, NOW);

  // #when two callers take it at the same moment
  const taken = await Promise.all([takePrepared(sql, entry.hash, NOW), takePrepared(sql, entry.hash, NOW)]);

  // #then one gets it and the other doesn't
  assert.deepEqual(taken.sort(), [false, true]);
});

test("saving a transaction forgets the ones whose window already closed", async () => {
  // #given one transaction whose window closed and one still open
  const stale = prepared(later(-1));
  await savePrepared(sql, stale, later(-120_000));

  // #when another is saved now
  await savePrepared(sql, prepared(), NOW);

  // #then the closed one is gone from the table
  const rows = await sql`SELECT 1 FROM prepared_transactions WHERE hash = ${stale.hash}`;
  assert.equal(rows.length, 0);
});
