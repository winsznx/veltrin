import assert from "node:assert/strict";
import { test } from "node:test";
import { currentPlace, PLACES, PRIMARY_PLACES, SECONDARY_PLACES } from "./places.ts";

test("the primary places come first: Home, Pay, Get paid and Credit", () => {
  // #given the navigation list
  // #when it's split into primary and secondary places
  // #then the four primary places lead, and the rest follow in order
  assert.deepEqual(PRIMARY_PLACES.map(({ label }) => label), ["Home", "Pay", "Get paid", "Credit"]);
  assert.deepEqual(SECONDARY_PLACES.map(({ label }) => label), ["Activity", "Rules", "Settings", "Help"]);
  assert.deepEqual(PLACES.slice(0, 4), PRIMARY_PLACES);
});

test("a place's own address marks that place with no further trail", () => {
  // #given each place's own address inside the app
  // #when the current place is read
  // #then it's that place, and the breadcrumb is its label alone
  assert.deepEqual(currentPlace("/app"), { place: PLACES[0], trail: ["Home"] });
  assert.deepEqual(currentPlace("/app/pay/new").trail, ["Pay"]);
  assert.deepEqual(currentPlace("/app/receive").trail, ["Get paid"]);
  assert.deepEqual(currentPlace("/app/credit/").trail, ["Credit"]);
});

test("a child route marks its parent place and names itself after it", () => {
  // #given routes that live under a place without being its address
  // #when the current place is read
  // #then the parent place is marked and the page's own label follows it
  assert.deepEqual(currentPlace("/app/invoices/new").trail, ["Get paid", "New invoice"]);
  assert.deepEqual(currentPlace("/app/invoices/dafcb565-cb3a-47bf-82ae-96525765aed9").trail, ["Get paid", "Invoice"]);
  assert.deepEqual(currentPlace("/app/fund").trail, ["Credit", "Add funds"]);
  assert.deepEqual(currentPlace("/app/activity/c39570b2-50d1-400c-937e-94cdf740482f").trail, ["Activity", "Payment"]);
  assert.equal(currentPlace("/app/vault/new").place?.key, "home");
});

test("a literal segment beats a wildcard one", () => {
  // #given scheduled payments, whose path a payment's own detail path would also match
  // #when the current place is read
  // #then the literal route wins over the payment detail
  assert.deepEqual(currentPlace("/app/pay/scheduled").trail, ["Pay", "Scheduled payments"]);
  assert.deepEqual(currentPlace("/app/pay/be762feb-db0c-40ee-8eb9-e23f7686c1f5").trail, ["Pay", "Payment"]);
});

test("a path no place claims marks nothing", () => {
  // #given an address the app has no page for
  // #when the current place is read
  // #then no place is marked and the breadcrumb is empty
  assert.deepEqual(currentPlace("/app/no-such-page"), { place: null, trail: [] });
  assert.deepEqual(currentPlace("/app/pay/scheduled/extra"), { place: null, trail: [] });
});
