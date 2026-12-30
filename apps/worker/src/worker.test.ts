import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { RateLimited } from "@veltrin/chains/iris";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import type { Database } from "@veltrin/store/database";
import { secondsSinceBeat } from "@veltrin/store/heartbeat";
import { createInvoice, markListed } from "@veltrin/store/invoices";
import { temporaryDatabase } from "@veltrin/store/testing";
import { advance, claim, find, history, postpone, register } from "@veltrin/store/transfers";
import type { Hex } from "viem";
import type { Allocator, Chain, Ports } from "./ports.ts";
import { retryDelay, run, workOnce } from "./worker.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE schedule_runs, transfers, transfer_events, quotes, allocations, invoices CASCADE`);

/** An attested message long enough to decode and zero in every field, so it matches no payment. */
const UNRELATED_BURN: Hex = `0x${"00".repeat(376)}`;

const unused = async (): Promise<never> => assert.fail("not expected in this test");
const chain: Chain = { height: unused, lookUp: unused, isDelivered: unused, prepareMint: unused, readDelivery: unused };
const allocator: Allocator = { hasFunds: async () => true, prepare: unused, lookUp: unused, read: unused, findByInvoice: unused };
const portsWith = (changes: { chain?: Partial<Chain>; allocator?: Partial<Allocator> }): Ports => ({
  chain: () => ({ ...chain, ...changes.chain }),
  allocator: { ...allocator, ...changes.allocator },
  messages: unused,
  reattest: unused,
  relaysOutsideApp: unused,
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

test("a transfer that stops for a person keeps the reason it stopped", async () => {
  // #given a burn Circle attested for another payment
  const { id } = await incoming();
  await postpone(sql, await advance(sql, (await claim(sql, 60_000))!, "ATTESTATION_PENDING"), 0);
  const messages = async () => [{ status: "complete", message: UNRELATED_BURN, attestation: "0x" as const }];

  // #when the worker reads it and stops
  await workOnce(sql, { ...portsWith({}), messages }, () => {});

  // #then the record still says why
  const { state, problem } = (await find(sql, id))!;
  assert.deepEqual([state, problem], ["ACTION_REQUIRED", "the burn does not match this payment: source chain"]);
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

/** A promise that settles only when the test says so. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/** Polls `check` until it holds, giving up after `withinMs`. */
async function eventually(check: () => Promise<boolean>, withinMs = 5_000): Promise<boolean> {
  for (const deadline = Date.now() + withinMs; Date.now() < deadline; await delay(10)) {
    if (await check()) return true;
  }
  return false;
}

test("a transfer stuck in a slow step holds up neither another transfer nor the sweeper", async () => {
  // #given a transfer whose step hangs, as a self-relay does while Ethereum Sepolia is slow
  const stuck = await incoming();
  const free = await incoming();
  const untracked = await createInvoice(sql, {
    id: randomUUID(),
    vault: "vault",
    invoice: new Uint8Array(32).fill(7),
    collection: "untracked collection",
    amount: 1_000_000n,
    title: "Design work",
    dueOn: null,
  });
  await markListed(sql, untracked.id);
  const hanging = gate();
  const stuckEntered = gate();
  let stuckLookUps = 0;
  const lookUp: Chain["lookUp"] = async (tx) => {
    if (tx === stuck.sourceTx) {
      stuckLookUps++;
      stuckEntered.open();
      await hanging.opened;
    }
    return "confirmed";
  };
  const swept: string[] = [];
  const prepare = async () => ({ hash: "sweep", send: async () => void swept.push(untracked.collection) });
  const ports: Ports = {
    ...portsWith({
      chain: { lookUp },
      // Each sweep expires unlanded, so the sweeper keeps sending one on every pass.
      allocator: { hasFunds: async (collection) => collection === untracked.collection, prepare, lookUp: async () => "expired" },
    }),
    messages: async () => [],
  };

  // #when the worker runs with room for both transfers
  const stop = new AbortController();
  const running = run(sql, ports, () => {}, stop.signal, { lanes: 4, sweepMs: 10 });
  await stuckEntered.opened;
  swept.length = 0;
  await eventually(async () => (await find(sql, free.id))?.state === "ATTESTATION_PENDING" && swept.length > 0);
  const whileStuck = {
    stuck: (await find(sql, stuck.id))?.state,
    free: (await find(sql, free.id))?.state,
    sweptMeanwhile: swept.length > 0,
    stuckLookUps,
  };
  hanging.open();
  stop.abort();
  await running;

  // #then the other transfer and the sweeper carry on, and no second lane touches the stuck transfer
  assert.deepEqual(whileStuck, { stuck: "SOURCE_SUBMITTING", free: "ATTESTATION_PENDING", sweptMeanwhile: true, stuckLookUps: 1 });
});

test("a running worker checks in even with nothing to move", async () => {
  // #given a worker that has never checked in
  await sql`DELETE FROM worker_heartbeat`;

  // #when it runs
  const stop = new AbortController();
  const running = run(sql, { ...portsWith({}), messages: async () => [] }, () => {}, stop.signal, { lanes: 1 });
  const seen = await eventually(async () => (await secondsSinceBeat(sql)) !== null);
  stop.abort();
  await running;

  // #then its heartbeat is there for the status page
  assert.equal(seen, true);
});
