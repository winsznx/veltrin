import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Database } from "./database.ts";
import { linkTransfer, saveQuote } from "./quotes.ts";
import {
  cancelSchedule,
  claimRun,
  claimedRuns,
  confirmRuleSchedule,
  confirmSchedule,
  createSchedule,
  findSchedule,
  listSchedules,
  liveRuleSchedules,
  releaseRun,
  runOfTransfer,
  type NewSchedule,
} from "./schedules.ts";
import { register } from "./transfers.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const RECIPIENT = "0x9d1422E3cC4Ff32d34b703Be6C0D0B15539352E7";
const weekly = (vault = VAULT): NewSchedule => ({
  vault,
  destination: "base-sepolia",
  recipient: RECIPIENT,
  amount: 25_000_000n,
  everyDays: 7,
  startsOn: "2026-12-24",
  endsOn: null,
  maxTotal: 100_000_000n,
  allowCredit: false,
  memo: "Studio rent, invoice KS-0142",
  consentHash: "a".repeat(64),
});
const quoteFor = () =>
  saveQuote(sql, { vault: VAULT, owner: "GOWNER", recipient: RECIPIENT, net: 25_000_000n, body: {}, validUntil: new Date(Date.now() + 60_000) });

test("a schedule keeps its terms, and a vault lists only its own", async () => {
  // #given confirmed schedules on two vaults
  const mine = await createSchedule(sql, weekly());
  const theirs = await createSchedule(sql, weekly("CBKZFI3WXYHWULGKZM5NYYVUWVOVVQQH2CU6HE34WMW6MGCZEJ7ENNSV"));
  await confirmSchedule(sql, mine.id);
  await confirmSchedule(sql, theirs.id);

  // #then the vault's list holds only its schedule, unchanged
  assert.deepEqual({ ...(await findSchedule(sql, mine.id)), confirmedAt: null }, mine);
  assert.deepEqual((await listSchedules(sql, VAULT, 10)).map(({ id }) => id), [mine.id]);
  assert.equal(mine.amount, 25_000_000n);
  assert.equal(mine.startsOn, "2026-12-24");
});

test("only one quote can claim a run", async () => {
  // #given a schedule and two quotes for its first run
  const schedule = await createSchedule(sql, weekly());
  const [first, second] = [await quoteFor(), await quoteFor()];

  // #when both try to claim it
  const claims = [await claimRun(sql, schedule.id, "2026-12-24", first.id), await claimRun(sql, schedule.id, "2026-12-24", second.id)];

  // #then the first holds it and the second is turned away
  assert.deepEqual(claims, [true, false]);
  assert.deepEqual((await claimedRuns(sql, schedule.id)).map(({ quote }) => quote), [first.id]);
});

test("a refused payment frees its run for another quote", async () => {
  // #given a run claimed by a quote the network then refused
  const schedule = await createSchedule(sql, weekly());
  const refused = await quoteFor();
  await claimRun(sql, schedule.id, "2026-12-24", refused.id);

  // #when the run is released
  await releaseRun(sql, refused.id);

  // #then a fresh quote can claim it
  assert.equal(await claimRun(sql, schedule.id, "2026-12-24", (await quoteFor()).id), true);
});

test("a receipt finds the schedule run its transfer paid", async () => {
  // #given a run whose quote became a transfer
  const schedule = await createSchedule(sql, weekly());
  const quote = await quoteFor();
  await claimRun(sql, schedule.id, "2026-12-31", quote.id);
  const transfer = await register(sql, {
    direction: "out",
    speed: "standard",
    sourceDomain: 27,
    destinationDomain: 6,
    sourceTx: `tx-${quote.id}`,
    sourceValidUntil: null,
    vault: VAULT,
    recipient: RECIPIENT,
    invoice: null,
    amount: 25_000_000n,
  });
  await linkTransfer(sql, quote.id, transfer.id);

  // #then the transfer leads back to the schedule and the run's due date
  const run = await runOfTransfer(sql, transfer.id);
  assert.equal(run?.schedule.id, schedule.id);
  assert.equal(run?.dueOn, "2026-12-31");
  assert.equal((await claimedRuns(sql, schedule.id))[0]?.transfer, transfer.id);
});

test("a schedule the owner hasn't signed for isn't listed, and is confirmed once", async () => {
  // #given a schedule nobody has confirmed
  const schedule = await createSchedule(sql, weekly());

  // #then the vault doesn't list it until it's confirmed, and a second confirmation changes nothing
  assert.equal((await listSchedules(sql, VAULT, 10)).some(({ id }) => id === schedule.id), false);
  assert.equal(await confirmSchedule(sql, schedule.id), true);
  assert.equal(await confirmSchedule(sql, schedule.id), false);
  assert.equal((await listSchedules(sql, VAULT, 10)).some(({ id }) => id === schedule.id), true);
});

const underRule = (): NewSchedule => ({
  ...weekly(),
  consentHash: "",
  rule: { wallet: "CBAQ5G6QIRPGTVZZRWFKBCUBRWLM6Z6CSTJPWCLRV3RMOALEUFTJMZ4X", maxAmount: 250_786_000n, maxFee: 786_000n, periodSeconds: 601_200, notBefore: new Date("2026-12-24T00:00:00Z"), ruleId: null },
});

test("a schedule under a rule keeps its limits, and confirming it sets the rule id", async () => {
  // #given a schedule a smart account's rule will carry
  const asked = await createSchedule(sql, underRule());

  // #when the chain shows the rule
  const confirmed = await confirmRuleSchedule(sql, asked.id, 2);

  // #then it's confirmed with the account's rule id and the limits as asked
  const found = await findSchedule(sql, asked.id);
  assert.deepEqual([confirmed, found?.rule?.ruleId, found?.rule?.maxAmount, found?.rule?.periodSeconds, found?.confirmedAt !== null], [true, 2, 250_786_000n, 601_200, true]);
});

test("a schedule signed by its owner can't be confirmed as one under a rule", async () => {
  // #given a schedule with no rule
  const signed = await createSchedule(sql, weekly());

  // #when it's confirmed as if a rule carried it
  const confirmed = await confirmRuleSchedule(sql, signed.id, 1);

  // #then nothing changes
  assert.equal(confirmed, false);
});

test("the worker sees only confirmed, uncancelled schedules under a rule", async () => {
  // #given one asked, one live and one cancelled schedule under rules, and a signed one
  const asked = await createSchedule(sql, underRule());
  const live = await createSchedule(sql, underRule());
  const cancelled = await createSchedule(sql, underRule());
  const signed = await createSchedule(sql, weekly());
  await confirmRuleSchedule(sql, live.id, 3);
  await confirmRuleSchedule(sql, cancelled.id, 4);
  await cancelSchedule(sql, cancelled.id);
  await confirmSchedule(sql, signed.id);

  // #when the worker lists them
  const ids = (await liveRuleSchedules(sql)).map(({ id }) => id);

  // #then only the live one is there
  assert.deepEqual([ids.includes(live.id), ids.includes(asked.id), ids.includes(cancelled.id), ids.includes(signed.id)], [true, false, false, false]);
});

test("a rule a cancelled schedule had can't confirm another one", async () => {
  // #given a cancelled schedule that ran under rule 6
  const first = await createSchedule(sql, underRule());
  await confirmRuleSchedule(sql, first.id, 6);
  await cancelSchedule(sql, first.id);

  // #when another schedule on the same account is confirmed under rule 6
  const second = await createSchedule(sql, underRule());

  // #then it's refused
  assert.equal(await confirmRuleSchedule(sql, second.id, 6), false);
});
