import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { temporaryDatabase } from "../test/temporary-database.ts";
import type { Database } from "./database.ts";
import { beat, secondsSinceBeat } from "./heartbeat.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

test("with no worker that has ever checked in, there's no heartbeat to report", async () => {
  // #given a fresh database
  // #when the heartbeat is read
  // #then there is none
  assert.equal(await secondsSinceBeat(sql), null);
});

test("a worker that checks in again replaces its last heartbeat", async () => {
  // #given a heartbeat from ten minutes ago
  await beat(sql);
  await sql`UPDATE worker_heartbeat SET at = now() - interval '10 minutes'`;
  const old = await secondsSinceBeat(sql);

  // #when the worker checks in
  await beat(sql);

  // #then only the new one counts
  assert.deepEqual([old, await secondsSinceBeat(sql)], [600, 0]);
});
