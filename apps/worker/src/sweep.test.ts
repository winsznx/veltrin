import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { Database } from "@veltrin/store/database";
import { createInvoice, findInvoice, markListed, type Invoice } from "@veltrin/store/invoices";
import { receivedInto } from "@veltrin/store/received";
import { unsettledSweeps } from "@veltrin/store/sweeps";
import { temporaryDatabase } from "@veltrin/store/testing";
import { register } from "@veltrin/store/transfers";
import type { Finding } from "@veltrin/chains/stellar";
import type { Allocator } from "./ports.ts";
import { SWEEP_MINIMUM, sweepOnce } from "./sweep.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());
beforeEach(() => sql`TRUNCATE transfers, transfer_events, invoices CASCADE`);

const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
/** An invoice whose address the owner opened, so the sweep watches it. */
const invoiceFor = async (): Promise<Invoice> => {
  const id = randomUUID();
  await createInvoice(sql, {
    id,
    vault: VAULT,
    invoice: Buffer.from(id.replaceAll("-", "").padEnd(64, "0"), "hex"),
    collection: `C${id}`,
    amount: 1_000_000n,
    title: "Design work",
    dueOn: null,
  });
  await markListed(sql, id);
  return (await findInvoice(sql, id))!;
};

/** An allocator whose addresses hold money when `funded` says so, recording every allocation it sends. */
function allocatorFor(funded: (collection: string) => boolean, refuse = new Set<string>()) {
  const sent: string[] = [];
  const ledger = { finding: "unknown" as Finding, received: 4_500_000n };
  const allocator: Allocator = {
    hasFunds: async (collection) => funded(collection),
    prepare: async (_vault, invoice) => {
      const key = Buffer.from(invoice).toString("hex");
      return {
        hash: `allocation ${key}`,
        send: async () => {
          if (refuse.has(key)) throw new Error("simulation failed: the rule is paused");
          sent.push(key);
        },
      };
    },
    lookUp: async () => ledger.finding,
    read: async (tx) => ({ tx, received: ledger.received, repaid: 0n, reserved: 0n, released: ledger.received }),
    findByInvoice: async () => undefined,
  };
  return { allocator, sent, ledger };
}

const keyOf = ({ invoice }: Invoice) => Buffer.from(invoice).toString("hex");

test("an address holding money nobody followed in gets the owner's rule, and an empty one is left alone", async () => {
  // #given two invoices, only one of which was paid without Veltrin following the payment
  const paid = await invoiceFor();
  await invoiceFor();
  const { allocator, sent } = allocatorFor((collection) => collection === paid.collection);

  // #when the worker sweeps
  const sweep = await sweepOnce(sql, allocator, () => {});

  // #then it allocates the paid one only
  assert.equal(sweep.sent, 1);
  assert.deepEqual(sent, [keyOf(paid)]);
});

test("an address holding less than the sweep's minimum is left until more arrives, so dust costs the keeper no fee", async () => {
  // #given one address holding a stroop of USDC and another holding the minimum
  const dust = await invoiceFor();
  const enough = await invoiceFor();
  const balances = new Map([
    [dust.collection, 1n],
    [enough.collection, SWEEP_MINIMUM],
  ]);
  const { allocator, sent } = allocatorFor(() => true);
  allocator.hasFunds = async (collection, atLeast = 1n) => (balances.get(collection) ?? 0n) >= atLeast;

  // #when the worker sweeps
  await sweepOnce(sql, allocator, () => {});

  // #then only the address holding the minimum is allocated
  assert.deepEqual(sent, [keyOf(enough)]);
});

test("an address a transfer is still paying is left to that transfer", async () => {
  // #given a funded invoice whose incoming transfer the worker is already following
  const followed = await invoiceFor();
  await register(sql, {
    direction: "in",
    speed: "fast",
    sourceDomain: 6,
    destinationDomain: 27,
    sourceTx: randomUUID(),
    sourceValidUntil: null,
    vault: followed.vault,
    recipient: followed.collection,
    invoice: followed.invoice,
    amount: null,
  });
  const { allocator, sent } = allocatorFor(() => true);

  // #when the worker sweeps
  await sweepOnce(sql, allocator, () => {});

  // #then the sweep doesn't race the transfer for it
  assert.deepEqual(sent, []);
});

test("one address the vault refuses doesn't stop the sweep reaching the next", async () => {
  // #given two paid invoices, the first of which the vault won't allocate yet
  const refused = await invoiceFor();
  const next = await invoiceFor();
  const { allocator, sent } = allocatorFor(() => true, new Set([keyOf(refused)]));
  const logged: string[] = [];

  // #when the worker sweeps
  const sweep = await sweepOnce(sql, allocator, (event) => logged.push(event));

  // #then it reports the refusal and still allocates the second
  assert.equal(sweep.sent, 1);
  assert.deepEqual(sent, [keyOf(next)]);
  assert.ok(logged.includes("untracked payment not allocated"));
});

test("an invoice past the first page is reached on a later sweep, and the sweep then starts over", async () => {
  // #given three invoices made at different times, the newest of them paid, and sweeps that read two at a time
  await invoiceFor();
  await invoiceFor();
  await sql`UPDATE invoices SET created_at = created_at - interval '1 minute'`;
  const newest = await invoiceFor();
  const { allocator, sent } = allocatorFor((collection) => collection === newest.collection);

  // #when the worker sweeps twice, carrying where the first sweep stopped into the second
  const first = await sweepOnce(sql, allocator, () => {}, null, 2);
  const second = await sweepOnce(sql, allocator, () => {}, first.next, 2);

  // #then the second sweep allocates the newest invoice and hands back no cursor, so the next one begins at the oldest
  assert.deepEqual({ firstSent: first.sent, sent, next: second.next }, { firstSent: 0, sent: [keyOf(newest)], next: null });
});

test("USDC sent straight to an invoice's address is counted once the sweep lands, and the address isn't swept twice meanwhile", async () => {
  // #given an invoice someone paid with a straight USDC transfer on Stellar
  const paid = await invoiceFor();
  const { allocator, sent, ledger } = allocatorFor((collection) => collection === paid.collection && ledger.finding !== "confirmed");

  // #when the worker sweeps it, sweeps again before the ledger shows it, then again once it has landed
  await sweepOnce(sql, allocator, () => {});
  await sweepOnce(sql, allocator, () => {});
  const before = await receivedInto(sql, paid);
  ledger.finding = "confirmed";
  await sweepOnce(sql, allocator, () => {});

  // #then it sent one allocation, counted nothing until it landed, then counted what it received
  assert.deepEqual({ sent: sent.length, before, after: await receivedInto(sql, paid) }, { sent: 1, before: 0n, after: 4_500_000n });
});

test("a sweep signed late in a long pass keeps its own time bound, so it isn't given up on while it can still land", async () => {
  // #given a pass that began a minute ago, and an allocation signed only now
  const paid = await invoiceFor();
  const { allocator } = allocatorFor((collection) => collection === paid.collection);
  const validUntil = new Date(Date.now() + 60_000);
  allocator.prepare = async () => ({ hash: "late", validUntil, send: async () => {} });

  // #when the worker sends it
  await sweepOnce(sql, allocator, () => {}, null, 200, Date.now() - 60_000);

  // #then the time bound saved is the one it was signed with
  assert.deepEqual((await unsettledSweeps(sql)).map((sweep) => sweep.validUntil), [validUntil]);
});

test("a sweep the ledger shows never landed is forgotten, so the address is tried again", async () => {
  // #given a paid invoice whose first sweep expired without landing
  const paid = await invoiceFor();
  const { allocator, sent, ledger } = allocatorFor((collection) => collection === paid.collection);
  await sweepOnce(sql, allocator, () => {});
  ledger.finding = "expired";

  // #when the worker sweeps again
  await sweepOnce(sql, allocator, () => {});

  // #then it sends a second allocation and counts nothing yet
  assert.deepEqual({ sent: sent.length, swept: await receivedInto(sql, paid) }, { sent: 2, swept: 0n });
});
