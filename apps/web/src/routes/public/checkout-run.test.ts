import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { ApiError, type Chain, type Invoice } from "../../lib/api.ts";
import { blockerFor, checkoutPath, report } from "./checkout-run.ts";

const BASE = { key: "base-sepolia", name: "Base Sepolia" } as Chain;

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

/** Answers each try in turn and repeats the last, passing the waits between them at once. */
function answers(...replies: { status: number; body: unknown }[]): { count: () => number } {
  mock.method(globalThis, "setTimeout", (done: () => void) => void queueMicrotask(done));
  const fetched = mock.method(globalThis, "fetch", () => {
    const { status, body } = replies[Math.min(fetched.mock.callCount(), replies.length - 1)] ?? { status: 500, body: {} };
    return Promise.resolve(Response.json(body, { status }));
  });
  return { count: () => fetched.mock.callCount() };
}

test("a burn the API can't see yet is reported again until it can", async () => {
  // #given a node that shows the burn on the second look
  answers({ status: 409, body: { error: "not confirmed" } }, { status: 200, body: { transfer: "t1" } });
  // #then the payer gets the transfer
  assert.equal(await report("i", BASE, "0x1"), "t1");
});

test("a burn that never shows stops after six tries", async () => {
  // #given an API that never sees it
  const tries = answers({ status: 409, body: { error: "not confirmed" } });
  await assert.rejects(report("i", BASE, "0x1"), ApiError);
  // #then it asked six times
  assert.equal(tries.count(), 6);
});

test("a refusal isn't asked again", async () => {
  // #given an API that says the burn isn't for this invoice
  const tries = answers({ status: 422, body: { error: "wrong address" } });
  await assert.rejects(report("i", BASE, "0x1"), { message: "Wrong address" });
  // #then once was enough
  assert.equal(tries.count(), 1);
});

test("an invoice takes a payment while it's open or partly paid", () => {
  // #given every status
  const statuses: Invoice["status"][] = ["open", "partly_paid", "not_open", "paying", "paid"];
  // #then only those two aren't blocked
  assert.deepEqual(statuses.filter((status) => blockerFor({ status } as Invoice) === null), ["open", "partly_paid"]);
});

test("the checkout link carries the chain to pay from", () => {
  // #then it names both
  assert.equal(checkoutPath("i1", BASE), "/invoices/i1/checkout?from=base-sepolia");
});
