import assert from "node:assert/strict";
import { test } from "node:test";
import type { Invoice } from "./api.ts";
import { demoBlocker } from "./demo-blocker.ts";

const invoice = (status: Invoice["status"], amount = "5"): Invoice => ({ status, amount }) as Invoice;

test("the demo payer pays an open invoice for exactly what it may send", () => {
  // #then nothing stops it
  assert.equal(demoBlocker(invoice("open"), "5", "5", true), null);
});

for (const [what, given, reason] of [
  ["is paid", [invoice("paid"), "5", "5", true], /already paid/],
  ["isn't open", [invoice("not_open"), "5", "5", true], /has to be open/],
  ["has a payment on its way", [invoice("paying"), "5", "5", true], /on its way/],
  ["asks for more than one payment may send", [invoice("open", "5.000001"), "5", "20", true], /at most 5\.00 USDC/],
  ["asks for more than is left today", [invoice("open"), "5", "4.99", true], /4\.99 USDC of test funds left/],
  ["is on a server with no demo payer", [invoice("open"), "5", "5", false], /isn't running/],
] as [string, Parameters<typeof demoBlocker>, RegExp][])
  test(`the demo payer won't pay an invoice that ${what}`, () => {
    // #then it says why
    assert.match(demoBlocker(...given) ?? "", reason);
  });
