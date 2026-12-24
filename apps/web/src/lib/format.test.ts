import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, compare, fromUnits, money, owed, percent, short } from "./format.ts";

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
