import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, clock, clockSeconds, compare, day, fromUnits, money, owed, percent, saleTerms, short, toUnits } from "./format.ts";

test("a sale that beats the oracle is said plainly, never as a negative cost", () => {
  // #given a sale that fetched 0.7684931 more than the oracle price
  // #when its terms are written
  const better = saleTerms("-0.7684931", "sale fees");
  // #then it reads as a gain against the oracle
  assert.equal(better, "0.76 better than the oracle price");
});

test("a sale below the oracle price is a cost", () => {
  // #given a sale that fetched 0.054 less than the oracle price
  // #when its terms are written
  const cost = saleTerms("0.0540000", "fees and price impact");
  // #then it reads as a cost
  assert.equal(cost, "costs 0.05 in fees and price impact");
});

test("money truncates toward zero and groups thousands", () => {
  assert.equal(money("192.8099999"), "192.80");
  assert.equal(money("1234567.5"), "1,234,567.50");
  assert.equal(money("0.0000001"), "0.00");
  assert.equal(money("-20.8612345"), "−20.86");
  assert.equal(money("-0.001"), "0.00");
  assert.equal(money("2000.0000000", 0), "2,000");
});

test("amount drops a fraction of zeros only", () => {
  assert.equal(amount("2000.0000000"), "2,000");
  assert.equal(amount("10.50"), "10.50");
});

test("units become exact decimals", () => {
  assert.equal(fromUnits("49993500", 7), "4.99935");
  assert.equal(fromUnits("7", 7), "0.0000007");
  assert.equal(fromUnits("10000000", 7), "1");
});

test("decimals become exact units and back", () => {
  // #given decimals with fewer, as many and more places than the unit has
  const values = ["4.99935", "0.0000007", "-8.0000056", "1.123456789"];
  // #when each becomes units with 7 places and back
  const units = values.map((value) => toUnits(value, 7));
  // #then nothing is lost within 7 places, and a longer fraction is cut toward zero
  assert.deepEqual(units, [49993500n, 7n, -80000056n, 11234567n]);
  assert.deepEqual(units.map((unit) => fromUnits(unit.toString(), 7)), ["4.99935", "0.0000007", "-8.0000056", "1.1234567"]);
});

test("decimals compare exactly, whatever their lengths", () => {
  assert.equal(compare("10.5", "10.4999999"), 1);
  assert.equal(compare("0.10", "0.1"), 0);
  assert.equal(compare("-1", "0"), -1);
});

test("addresses shorten around their prefix, and basis points read as percent", () => {
  assert.equal(short("0xBcbf67138Ea52CDd06E80F9403dE60B512C28C96"), "0xBcbf…8C96");
  assert.equal(short("CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR"), "CA3W…7CKR");
  assert.equal(percent(5000), "50%");
  assert.equal(percent(1250), "12.5%");
});

test("what is owed rounds up, so a debt is never shown as less", () => {
  assert.equal(owed("20.8580284"), "20.86");
  assert.equal(owed("20.8500000"), "20.85");
  assert.equal(owed("999.999"), "1,000.00");
  assert.equal(owed("0.0000001"), "0.01");
});

test("a time is read in the zone the screen names, and a due date stays the day it was written", () => {
  // #given an instant just after midnight UTC
  const at = "2026-12-25T00:23:05.000Z";

  // #when it's shown in UTC and in a zone an hour behind
  const utc = [clock(at, "UTC"), clockSeconds(at, "UTC"), day(at)];
  const behind = [clock(at, "Atlantic/Azores"), clockSeconds(at, "Atlantic/Azores"), day(at, "Atlantic/Azores")];

  // #then each reads its own zone's clock and calendar, and day() defaults to UTC
  assert.deepEqual(utc, ["00:23", "00:23:05", "25 Dec 2026"]);
  assert.deepEqual(behind, ["23:23", "23:23:05", "24 Dec 2026"]);
});
