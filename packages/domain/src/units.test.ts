import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUnits, parseUnits } from "./units.ts";

test("decimal text and units round-trip exactly", () => {
  assert.equal(parseUnits("1.5", 6), 1_500_000n);
  assert.equal(parseUnits("0.000001", 6), 1n);
  assert.equal(formatUnits(1_500_000n, 6), "1.500000");
  assert.equal(formatUnits(-1n, 7), "-0.0000001");
  assert.equal(formatUnits(9_007_199_254_740_993_000_001n, 6), "9007199254740993.000001");
});

test("refuses anything that is not a plain positive decimal", () => {
  for (const text of ["1.0000001", "-1", "1e6", "", " 1", "0x10", "1,5"]) assert.throws(() => parseUnits(text, 6));
});
