import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import type { AddressInfo } from "node:net";
import { checkReadiness } from "./health.ts";

const NOW_SECONDS = 1_000_000;
const now = () => NOW_SECONDS * 1000;
const databaseUp = async () => [];

let reply: unknown;
const rpc = createServer((_, response) => response.end(JSON.stringify(reply))).listen(0);
const url = `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`;
after(() => rpc.close());

const ledgerClosed = (secondsAgo: number) => ({
  result: { status: "healthy", latestLedger: 42, latestLedgerCloseTime: String(NOW_SECONDS - secondsAgo) },
});

test("is ready while ledgers keep closing", async () => {
  reply = ledgerClosed(5);
  assert.deepEqual(await checkReadiness(url, databaseUp, now), {
    ready: true,
    database: { healthy: true },
    stellar: { healthy: true, ledger: 42, ledgerAgeSeconds: 5 },
  });
});

test("is not ready when the newest ledger is old", async () => {
  reply = ledgerClosed(300);
  assert.equal((await checkReadiness(url, databaseUp, now)).ready, false);
});

test("treats a JSON-RPC error as a failure even though HTTP succeeded", async () => {
  reply = { error: { message: "down" } };
  assert.deepEqual(await checkReadiness(url, databaseUp, now), {
    ready: false,
    database: { healthy: true },
    stellar: { healthy: false, error: "down" },
  });
});

test("reports an unreachable RPC instead of throwing", async () => {
  assert.equal((await checkReadiness("http://127.0.0.1:1", databaseUp, now)).ready, false);
});

test("is not ready without its database", async () => {
  reply = ledgerClosed(5);
  const databaseDown = async () => {
    throw new Error("connection refused");
  };
  const readiness = await checkReadiness(url, databaseDown, now);
  assert.deepEqual([readiness.ready, readiness.database.healthy, readiness.stellar.healthy], [false, false, true]);
});
