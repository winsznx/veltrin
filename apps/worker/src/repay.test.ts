import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { PolicySchedule } from "@veltrin/chains/policy";
import type { Database } from "@veltrin/store/database";
import { askForRepayRule, confirmRepayRule, findRepayRule, repaymentsOf, type RepayRule } from "@veltrin/store/repay-rules";
import { temporaryDatabase } from "@veltrin/store/testing";
import { repayOnce, type RepayPorts } from "./repay.ts";

const NOW = new Date("2026-12-28T12:00:00Z");
const SECONDS = NOW.getTime() / 1000;
const DAY = 86_400;
const SCHEDULER = "ab".repeat(32);
const contract = (): string => StrKey.encodeContract(Keypair.random().rawPublicKey());
const quiet = (): void => undefined;

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

async function liveRule(cap = 3_000_000n, ruleId = 1): Promise<RepayRule> {
  const asked = await askForRepayRule(sql, { vault: contract(), wallet: contract(), maxAmount: cap, periodSeconds: DAY, notBefore: new Date((SECONDS - DAY) * 1000) });
  await confirmRepayRule(sql, asked.id, ruleId);
  return (await findRepayRule(sql, asked.id))!;
}

const scheduleFor = (rule: RepayRule, overrides: Partial<PolicySchedule> = {}): PolicySchedule => ({
  kind: "repay",
  vault: rule.vault,
  maxAmount: rule.maxAmount,
  periodSeconds: DAY,
  notBefore: SECONDS - DAY,
  scheduler: { verifier: contract(), publicKey: SCHEDULER },
  payout: null,
  lastPaid: null,
  ...overrides,
});

/** The chain as the worker sees it, for the one rule under test. Every other live rule reads as not due. */
function fakePorts(rule: RepayRule, { schedule = scheduleFor(rule) as PolicySchedule | null, cash = 10_000_000n, debt = 10_000_000n, ledger = 100 as number | null, refuse = false } = {}) {
  const repaid: { vault: string; ruleId: number; amount: bigint }[] = [];
  const ports: RepayPorts = {
    scheduler: SCHEDULER,
    schedule: async (wallet) => (wallet === rule.wallet ? schedule : scheduleFor(rule, { lastPaid: SECONDS })),
    owed: async () => ({ cash, debt }),
    repay: async (_wallet, vault, ruleId, amount) => {
      if (refuse) throw new Error("the relay refused the repayment with 422");
      repaid.push({ vault, ruleId, amount });
      return { hash: randomUUID(), ledger };
    },
    outcome: async () => null,
  };
  return { ports, repaid };
}

test("a due rule repays up to its cap from the vault's cash", async () => {
  // #given
  const rule = await liveRule(3_000_000n, 4);
  const { ports, repaid } = fakePorts(rule);
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.deepEqual(repaid, [{ vault: rule.vault, ruleId: 4, amount: 3_000_000n }]);
});

test("a repayment never asks for more than the vault holds in cash", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { cash: 1_200_000n });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.equal(repaid[0]?.amount, 1_200_000n);
});

test("a repayment never asks for more than the vault owes", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { debt: 700_000n });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.equal(repaid[0]?.amount, 700_000n);
});

test("the cap the account holds wins over the one the database remembers", async () => {
  // #given
  const rule = await liveRule(3_000_000n);
  const { ports, repaid } = fakePorts(rule, { schedule: scheduleFor(rule, { maxAmount: 1_000_000n }) });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.equal(repaid[0]?.amount, 1_000_000n);
});

test("nothing is sent before the period has passed", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { schedule: scheduleFor(rule, { lastPaid: SECONDS - DAY + 60 }) });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.equal(repaid.length, 0);
});

test("a vault with no debt sends nothing", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { debt: 0n });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.equal(repaid.length, 0);
});

test("a rule that names another scheduler key is never signed", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { schedule: scheduleFor(rule, { scheduler: { verifier: contract(), publicKey: "cd".repeat(32) } }) });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.equal(repaid.length, 0);
});

test("a rule the account removed is dropped and never repaid", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { schedule: null });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  assert.deepEqual([repaid.length, (await findRepayRule(sql, rule.id))?.removedAt !== null], [0, true]);
});

test("a landed repayment is recorded with its ledger", async () => {
  // #given
  const rule = await liveRule();
  const { ports } = fakePorts(rule, { ledger: 6_500_123 });
  // #when
  await repayOnce(sql, ports, quiet, NOW);
  // #then
  const [repayment] = await repaymentsOf(sql, rule.id);
  assert.deepEqual([repayment?.status, repayment?.ledger, repayment?.amount], ["landed", 6_500_123, 3_000_000n]);
});

test("while a repayment is still pending the rule waits for it", async () => {
  // #given
  const rule = await liveRule();
  const { ports, repaid } = fakePorts(rule, { ledger: null });
  await repayOnce(sql, ports, quiet, NOW);
  // #when
  await repayOnce(sql, ports, quiet, new Date(NOW.getTime() + 60_000));
  // #then
  assert.equal(repaid.length, 1);
});

test("a pending repayment is settled once the network decides, and a failed one is tried again", async () => {
  // #given
  const rule = await liveRule();
  const { ports } = fakePorts(rule, { ledger: null });
  await repayOnce(sql, ports, quiet, NOW);
  const [sent] = await repaymentsOf(sql, rule.id);
  ports.outcome = async (hash) => (hash === sent?.tx ? { status: "failed", ledger: 6_500_200 } : null);
  // #when
  await repayOnce(sql, ports, quiet, new Date(NOW.getTime() + 60_000));
  // #then
  const repayment = (await repaymentsOf(sql, rule.id)).find(({ tx }) => tx === sent?.tx);
  assert.deepEqual([repayment?.status, repayment?.ledger, (await repaymentsOf(sql, rule.id)).length], ["failed", 6_500_200, 2]);
});

test("a refused repayment is logged and records nothing", async () => {
  // #given
  const rule = await liveRule();
  const { ports } = fakePorts(rule, { refuse: true });
  const events: string[] = [];
  // #when
  await repayOnce(sql, ports, (event, detail) => detail.rule === rule.id && events.push(event), NOW);
  // #then
  assert.deepEqual([events, (await repaymentsOf(sql, rule.id)).length], [["repayment failed"], 0]);
});
