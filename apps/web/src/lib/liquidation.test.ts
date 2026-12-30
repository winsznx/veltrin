import assert from "node:assert/strict";
import { test } from "node:test";
import { liquidationWarning } from "./liquidation.ts";

const at = (health: string | null, liquidating = false) => liquidationWarning({ health, minHealth: "1.25", debt: "8", liquidating });

test("a vault at or above its floor gets no warning", () => {
  // #given health at the floor
  // #when the warning is read
  // #then there is none
  assert.equal(at("1.2500000"), null);
});

test("a vault under its floor is told how far XLM can fall and to act before a liquidation starts", () => {
  // #given health between the pool's limit and the floor
  // #when the warning is read
  // #then it gives the fall left and what to do now
  assert.equal(
    at("1.2000000")?.body,
    "Health is 1.20. If XLM falls another 16.7%, health reaches 1.00, and below that anyone can start a liquidation. Repay from cash or add XLM now, because once a liquidation starts the vault can't do either.",
  );
});

test("a vault under the pool's limit is told it can be liquidated now", () => {
  // #given health below 1
  // #when the warning is read
  // #then its title says so
  assert.equal(at("0.9900000")?.title, "This vault can be liquidated now.");
});

test("a running liquidation says what the vault can still do, whatever its health reads", () => {
  // #given a liquidation on a vault whose price is missing
  // #when the warning is read
  // #then it names what still works
  assert.match(at(null, true)?.body ?? "", /still withdraw cash, pay from cash and move your reserve to cash/);
});
