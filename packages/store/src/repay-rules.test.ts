import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Database } from "./database.ts";
import {
  askForRepayRule,
  confirmRepayRule,
  liveRepayRule,
  liveRepayRules,
  markRepayRuleRemoved,
  nameRepayment,
  repaymentsOf,
  saveRepayment,
  settleRepayment,
  unsettledRepayments,
} from "./repay-rules.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const ask = (vault = `C${randomUUID()}`) =>
  askForRepayRule(sql, { vault, wallet: `C${randomUUID()}`, maxAmount: 5_000_000n, periodSeconds: 86_400, notBefore: new Date("2026-12-28T00:00:00Z") });

test("a rule the owner asked for isn't live until it's confirmed", async () => {
  // #given
  const rule = await ask();
  // #when
  const live = await liveRepayRule(sql, rule.vault);
  // #then
  assert.equal(live, undefined);
});

test("a confirmed rule is live with the account's rule id", async () => {
  // #given
  const rule = await ask();
  // #when
  const confirmed = await confirmRepayRule(sql, rule.id, 4);
  // #then
  const live = await liveRepayRule(sql, rule.vault);
  assert.deepEqual([confirmed, live?.id, live?.ruleId, live?.maxAmount], [true, rule.id, 4, 5_000_000n]);
});

test("a vault never has two live rules", async () => {
  // #given
  const vault = `C${randomUUID()}`;
  const first = await ask(vault);
  const second = await ask(vault);
  await confirmRepayRule(sql, first.id, 1);
  // #when
  const confirmed = await confirmRepayRule(sql, second.id, 2);
  // #then
  assert.equal(confirmed, false);
});

test("a removed rule stops being live and can't be confirmed again", async () => {
  // #given
  const rule = await ask();
  await confirmRepayRule(sql, rule.id, 1);
  // #when
  const removed = await markRepayRuleRemoved(sql, rule.id);
  // #then
  const live = (await liveRepayRules(sql)).some(({ id }) => id === rule.id);
  assert.deepEqual([removed, live, await confirmRepayRule(sql, rule.id, 1)], [true, false, false]);
});

test("a repayment is saved as sent and settled once the ledger shows it", async () => {
  // #given
  const rule = await ask();
  await confirmRepayRule(sql, rule.id, 1);
  const id = await saveRepayment(sql, { request: randomUUID(), rule: rule.id, amount: 3_000_000n });
  const waiting = (await unsettledRepayments(sql)).some((repayment) => repayment.id === id);
  await nameRepayment(sql, id, randomUUID());
  // #when
  await settleRepayment(sql, id, "landed", 6_500_000);
  // #then
  const [repayment] = await repaymentsOf(sql, rule.id);
  assert.deepEqual([waiting, repayment?.status, repayment?.ledger, repayment?.amount], [true, "landed", 6_500_000, 3_000_000n]);
});
