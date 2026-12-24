import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { RateLimited } from "@veltrin/chains/iris";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { temporaryDatabase } from "@veltrin/store/testing";
import { advance, claim, find, history, postpone, register } from "@veltrin/store/transfers";
import type { Allocator, Chain, Ports } from "./ports.ts";
import { retryDelay, workOnce } from "./worker.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE schedule_runs, transfers, transfer_events, quotes, allocations`);

const unused = async (): Promise<never> => assert.fail("not expected in this test");
const chain: Chain = { height: unused, lookUp: unused, isDelivered: unused, prepareMint: unused, readDelivery: unused };
const allocator: Allocator = { hasFunds: async () => true, prepare: unused, lookUp: unused, read: unused, findByInvoice: unused };
const portsWith = (changes: { chain?: Partial<Chain>; allocator?: Partial<Allocator> }): Ports => ({
  chain: () => ({ ...chain, ...changes.chain }),
  allocator: { ...allocator, ...changes.allocator },
  messages: unused,
  reattest: unused,
});

const incoming = () =>
  register(sql, {
    direction: "in",
    speed: "fast",
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTx: randomUUID(),
    sourceValidUntil: null,
    vault: "vault",
    recipient: "collection",
    invoice: new Uint8Array(32),
    amount: null,
  });

async function delivered() {
  const { id } = await incoming();
  let held = (await claim(sql, 60_000))!;
  for (const state of ["ATTESTATION_PENDING", "ATTESTED", "DELIVERY_CONFIRMED"] as const) {
    held = await advance(sql, held, state);
  }
  await postpone(sql, held, 0);
  return id;
}

test("the hash is saved before anything is sent", async () => {
  const id = await delivered();
  let savedWhenSent: string | null | undefined;
  const prepare = async () => ({
    hash: "allocation",
    send: async () => {
      savedWhenSent = (await find(sql, id))!.allocationTx;
      throw new Error("connection lost after sending");
    },
  });
  await workOnce(sql, portsWith({ allocator: { prepare } }), () => {});

  assert.equal(savedWhenSent, "allocation");
  const transfer = (await find(sql, id))!;
  assert.equal(transfer.state, "ALLOCATING", "an unclear answer must not be treated as a failure");
  assert.equal(transfer.problem, "connection lost after sending");
});

test("a submission the network refused goes straight back for another try", async () => {
  const id = await delivered();
  const send = async () => {
    throw new SubmissionRejected("stale sequence number");
  };
  await workOnce(sql, portsWith({ allocator: { prepare: async () => ({ hash: "allocation", send }) } }), () => {});

  assert.equal((await find(sql, id))!.state, "DELIVERY_CONFIRMED");
  assert.deepEqual(
    (await history(sql, id)).slice(-2).map(({ to }) => to),
    ["ALLOCATING", "DELIVERY_CONFIRMED"],
  );
});

test("an outage is recorded and retried without losing the transfer", async () => {
  const { id } = await incoming();
  const lookUp = async () => {
    throw new Error("rpc down");
  };
  await workOnce(sql, portsWith({ chain: { lookUp } }), () => {});
  const transfer = (await find(sql, id))!;
  assert.deepEqual([transfer.state, transfer.problem, transfer.failures], ["SOURCE_SUBMITTING", "rpc down", 1]);
  assert.equal(await claim(sql, 60_000), undefined);
});

test("waits as long as Circle asks when rate limited", async () => {
  await incoming();
  const lookUp = async () => {
    throw new RateLimited(123_000);
  };
  const waits: unknown[] = [];
  await workOnce(sql, portsWith({ chain: { lookUp } }), (_, { waitMs }) => waits.push(waitMs));
  assert.deepEqual(waits, [123_000]);
});

test("retries slow down, stay bounded and never bunch up", () => {
  assert.ok(retryDelay(3, 0) > retryDelay(0, 1));
  assert.equal(retryDelay(50, 1), 300_000);
  assert.notEqual(retryDelay(4, 0.1), retryDelay(4, 0.9));
});
