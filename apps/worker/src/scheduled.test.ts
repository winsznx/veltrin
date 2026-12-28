import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { PolicySchedule } from "@veltrin/chains/policy";
import type { Database } from "@veltrin/store/database";
import { confirmRuleSchedule, createSchedule, findSchedule, type Schedule } from "@veltrin/store/schedules";
import { temporaryDatabase } from "@veltrin/store/testing";
import { payScheduledOnce, type ScheduledPorts } from "./scheduled.ts";

const DAY = 86_400;
const STARTS = "2026-12-21";
const WEEK = 7 * DAY - 3600;
const RUN_OPEN = new Date("2026-12-28T00:10:00Z");
const SCHEDULER = "ab".repeat(32);
const contract = (): string => StrKey.encodeContract(Keypair.random().rawPublicKey());
const quiet = (): void => undefined;

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

async function liveSchedule(ruleId = 1): Promise<Schedule> {
  const asked = await createSchedule(sql, {
    vault: contract(),
    destination: "base-sepolia",
    recipient: "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7",
    amount: 25_000_000n,
    everyDays: 7,
    startsOn: STARTS,
    endsOn: null,
    maxTotal: 100_000_000n,
    allowCredit: false,
    memo: "Studio rent",
    consentHash: "",
    rule: { wallet: contract(), maxAmount: 251_579_980n, maxFee: 1_579_980n, periodSeconds: WEEK, notBefore: new Date(`${STARTS}T00:00:00Z`), ruleId: null },
  });
  await confirmRuleSchedule(sql, asked.id, ruleId);
  return (await findSchedule(sql, asked.id))!;
}

const onChainFor = (schedule: Schedule, changes: Partial<PolicySchedule> = {}): PolicySchedule => ({
  kind: "pay_out",
  vault: schedule.vault,
  maxAmount: schedule.rule!.maxAmount,
  periodSeconds: WEEK,
  notBefore: Date.parse(`${STARTS}T00:00:00Z`) / 1000,
  scheduler: { verifier: contract(), publicKey: SCHEDULER },
  payout: { recipient: "00".repeat(32), domain: 6, maxFee: schedule.rule!.maxFee },
  lastPaid: Date.parse(`${STARTS}T00:05:00Z`) / 1000,
  ...changes,
});

/** The chain and the API for the one schedule under test. Every other live schedule reads as not due. */
function fakePorts(schedule: Schedule, { onChain = onChainFor(schedule) as PolicySchedule | null, nothingOpen = false, fails = false } = {}) {
  const paid: { schedule: string; ruleId: number }[] = [];
  const ports: ScheduledPorts = {
    scheduler: SCHEDULER,
    schedule: async (wallet) => (wallet === schedule.rule!.wallet ? onChain : onChainFor(schedule, { lastPaid: RUN_OPEN.getTime() / 1000 })),
    pay: async (id, ruleId) => {
      if (fails) throw new Error("the vault's cash can't pay this run");
      if (nothingOpen) return null;
      paid.push({ schedule: id, ruleId });
      return { quote: randomUUID(), dueOn: "2026-12-28", transfer: randomUUID(), sent: "sent" };
    },
  };
  return { ports, paid };
}

test("an open run is paid under the schedule's rule once the policy's period has passed", async () => {
  // #given last week's run was paid at 00:05 and this week's opened at midnight
  const schedule = await liveSchedule(6);
  const { ports, paid } = fakePorts(schedule);
  // #when the worker looks
  await payScheduledOnce(sql, ports, quiet, RUN_OPEN);
  // #then it pays this week's run under rule 6
  assert.deepEqual(paid, [{ schedule: schedule.id, ruleId: 6 }]);
});

test("nothing is paid while the policy's period hasn't passed", async () => {
  // #given the run was already paid today
  const schedule = await liveSchedule();
  const { ports, paid } = fakePorts(schedule, { onChain: onChainFor(schedule, { lastPaid: Date.parse("2026-12-28T00:01:00Z") / 1000 }) });
  // #when the worker looks
  await payScheduledOnce(sql, ports, quiet, RUN_OPEN);
  // #then it waits
  assert.equal(paid.length, 0);
});

test("nothing is paid between runs", async () => {
  // #given the run due on 28 Dec closed three days later
  const schedule = await liveSchedule();
  const { ports, paid } = fakePorts(schedule);
  // #when the worker looks on 1 Jan
  await payScheduledOnce(sql, ports, quiet, new Date("2027-01-01T12:00:00Z"));
  // #then there's no run to pay
  assert.equal(paid.length, 0);
});

test("a schedule whose rule the account removed is cancelled and never paid", async () => {
  // #given the owner removed the rule from their account
  const schedule = await liveSchedule();
  const { ports, paid } = fakePorts(schedule, { onChain: null });
  // #when the worker looks
  await payScheduledOnce(sql, ports, quiet, RUN_OPEN);
  // #then the schedule is cancelled
  assert.deepEqual([paid.length, (await findSchedule(sql, schedule.id))?.cancelledAt !== null], [0, true]);
});

test("a rule that names another scheduler key is never signed", async () => {
  // #given the account's rule names someone else's key
  const schedule = await liveSchedule();
  const { ports, paid } = fakePorts(schedule, { onChain: onChainFor(schedule, { scheduler: { verifier: contract(), publicKey: "cd".repeat(32) } }) });
  // #when the worker looks
  await payScheduledOnce(sql, ports, quiet, RUN_OPEN);
  // #then nothing is paid
  assert.equal(paid.length, 0);
});

test("a run the API won't quote is left alone", async () => {
  // #given the API says the run is already paid
  const schedule = await liveSchedule();
  const { ports } = fakePorts(schedule, { nothingOpen: true });
  const events: string[] = [];
  // #when the worker looks
  await payScheduledOnce(sql, ports, (event, detail) => detail.schedule === schedule.id && events.push(event), RUN_OPEN);
  // #then nothing is logged as paid or failed
  assert.deepEqual(events, []);
});

test("a run that can't be paid is logged and the schedule stays live", async () => {
  // #given the vault's cash is short
  const schedule = await liveSchedule();
  const { ports } = fakePorts(schedule, { fails: true });
  const events: string[] = [];
  // #when the worker looks
  await payScheduledOnce(sql, ports, (event, detail) => detail.schedule === schedule.id && events.push(event), RUN_OPEN);
  // #then the failure is logged and the schedule isn't cancelled
  assert.deepEqual([events, (await findSchedule(sql, schedule.id))?.cancelledAt], [["scheduled payout failed"], null]);
});
