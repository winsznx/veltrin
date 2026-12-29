import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Database } from "./database.ts";
import {
  bookStarterSend,
  findStarterSend,
  noteStarterTransaction,
  releaseStarterSend,
  settleStarterSend,
  starterSentToday,
  type StarterCaps,
} from "./starter-funds.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const XLM = 10_000_000n;
const caps: StarterCaps = { perDay: 100n * XLM, floor: 1_000n * XLM };
const at = (iso: string) => new Date(iso);
const account = () => `C${randomUUID()}`;
const ask = (who: string, now = at("2026-12-29T10:00:00Z"), balance = 10_000n * XLM) => ({ account: who, amount: 20n * XLM, balance, balanceReadAt: now });

test("an account is booked once, and asking again returns its first booking", async () => {
  // #given one account booked
  const who = account();
  await bookStarterSend(sql, ask(who), caps, at("2026-12-29T10:00:00Z"));

  // #when it asks again a minute later
  const again = await bookStarterSend(sql, ask(who, at("2026-12-29T10:01:00Z")), caps, at("2026-12-29T10:01:00Z"));

  // #then it gets the booking from the first ask, not a new one
  assert.deepEqual("existing" in again ? again.existing.bookedAt : null, at("2026-12-29T10:00:00Z"));
});

test("two tabs asking at once for one account make a single booking", async () => {
  // #given a database of its own and one account
  const fresh = await temporaryDatabase();
  const who = account();

  // #when two asks for it run at the same moment
  const answers = await Promise.all([bookStarterSend(fresh.sql, ask(who), caps, at("2026-12-29T10:00:00Z")), bookStarterSend(fresh.sql, ask(who), caps, at("2026-12-29T10:00:00Z"))]);

  // #then one booked it and the other found that booking
  assert.deepEqual(answers.map((answer) => Object.keys(answer)[0]).sort(), ["booked", "existing"]);
  await fresh.drop();
});

test("a booking that would take the day past its cap is refused", async () => {
  // #given a database of its own with 100 XLM booked today, the whole cap
  const fresh = await temporaryDatabase();
  for (let i = 0; i < 5; i += 1) await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-29T09:00:00Z"));

  // #when another account asks
  const refused = await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-29T10:00:00Z"));

  // #then the day is full
  assert.deepEqual(refused, { full: "day", sentToday: 100n * XLM });
  await fresh.drop();
});

test("sends from more than a day ago no longer count against the cap", async () => {
  // #given a database of its own whose whole cap was booked 25 hours ago
  const fresh = await temporaryDatabase();
  for (let i = 0; i < 5; i += 1) await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-28T09:00:00Z"));

  // #when another account asks now
  const booking = await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-29T10:00:00Z"));

  // #then it is booked
  assert.ok("booked" in booking);
  await fresh.drop();
});

test("a send that would leave the fee account under the floor is refused", async () => {
  // #given a database of its own and a fee account holding 1,010 XLM, with a floor of 1,000
  const fresh = await temporaryDatabase();

  // #when an account asks for 20 XLM
  const refused = await bookStarterSend(fresh.sql, ask(account(), at("2026-12-29T10:00:00Z"), 1_010n * XLM), caps, at("2026-12-29T10:00:00Z"));

  // #then the floor stops it
  assert.deepEqual(refused, { low: "floor", balance: 1_010n * XLM, pending: 0n });
  await fresh.drop();
});

test("sends not yet landed count against the floor as if already paid", async () => {
  // #given a database of its own, a fee account holding 1,030 XLM and one 20 XLM send booked but not landed
  const fresh = await temporaryDatabase();
  const now = at("2026-12-29T10:00:00Z");
  await bookStarterSend(fresh.sql, ask(account(), now, 1_030n * XLM), caps, now);

  // #when a second account asks against the same balance
  const refused = await bookStarterSend(fresh.sql, ask(account(), now, 1_030n * XLM), caps, now);

  // #then the first send's 20 XLM is counted, and the floor stops the second
  assert.deepEqual(refused, { low: "floor", balance: 1_030n * XLM, pending: 20n * XLM });
  await fresh.drop();
});

test("a send that landed after the balance was read still counts against that balance", async () => {
  // #given a database of its own with a send that landed at 10:00:05
  const fresh = await temporaryDatabase();
  const first = account();
  await bookStarterSend(fresh.sql, ask(first), caps, at("2026-12-29T10:00:00Z"));
  await noteStarterTransaction(fresh.sql, first, randomUUID(), at("2026-12-29T10:01:00Z"));
  await settleStarterSend(fresh.sql, first, { ledger: 9, fee: 100_000n }, at("2026-12-29T10:00:05Z"));

  // #when another account asks with a balance of 1,030 XLM read at 10:00:01, before that send landed
  const refused = await bookStarterSend(fresh.sql, ask(account(), at("2026-12-29T10:00:01Z"), 1_030n * XLM), caps, at("2026-12-29T10:00:06Z"));

  // #then the landed send is still taken out of the balance it wasn't in yet
  assert.deepEqual(refused, { low: "floor", balance: 1_030n * XLM, pending: 20n * XLM });
  await fresh.drop();
});

test("a booking is given one transaction, never a second", async () => {
  // #given an account booked and given a transaction
  const who = account();
  await bookStarterSend(sql, ask(who), caps, at("2026-12-29T10:00:00Z"));
  await noteStarterTransaction(sql, who, randomUUID(), at("2026-12-29T10:01:00Z"));

  // #when a second transaction is noted for it
  const second = await noteStarterTransaction(sql, who, randomUUID(), at("2026-12-29T10:01:00Z"));

  // #then it is refused
  assert.equal(second, false);
});

test("a booking that never landed is released and can be booked again", async () => {
  // #given an account whose send was booked and released before it had a transaction
  const who = account();
  await bookStarterSend(sql, ask(who), caps, at("2026-12-29T10:00:00Z"));
  await releaseStarterSend(sql, who, null);

  // #when it asks again
  const booking = await bookStarterSend(sql, ask(who), caps, at("2026-12-29T10:02:00Z"));

  // #then it is booked anew
  assert.ok("booked" in booking);
});

test("a landed send is never released", async () => {
  // #given an account whose send landed
  const who = account();
  await bookStarterSend(sql, ask(who), caps, at("2026-12-29T10:00:00Z"));
  await noteStarterTransaction(sql, who, randomUUID(), at("2026-12-29T10:01:00Z"));
  await settleStarterSend(sql, who, { ledger: 12, fee: 100_000n }, at("2026-12-29T10:00:05Z"));

  // #when it is released
  await releaseStarterSend(sql, who, (await findStarterSend(sql, who))?.tx ?? null);

  // #then it is still there, with its ledger
  assert.equal((await findStarterSend(sql, who))?.ledger, 12);
});

test("releasing a booking as never built keeps it once it has a transaction", async () => {
  // #given an account whose booking was given a transaction after a reader saw it without one
  const who = account();
  await bookStarterSend(sql, ask(who), caps, at("2026-12-29T10:00:00Z"));
  await noteStarterTransaction(sql, who, randomUUID(), at("2026-12-29T10:01:00Z"));

  // #when that reader releases it as never built
  await releaseStarterSend(sql, who, null);

  // #then the booking and its transaction stay
  assert.notEqual((await findStarterSend(sql, who))?.tx ?? null, null);
});

test("the day's total counts every account booked in the last day", async () => {
  // #given a database of its own with two accounts booked today and one yesterday
  const fresh = await temporaryDatabase();
  await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-28T08:00:00Z"));
  await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-29T09:00:00Z"));
  await bookStarterSend(fresh.sql, ask(account()), caps, at("2026-12-29T09:30:00Z"));

  // #when today's total is read
  const today = await starterSentToday(fresh.sql, at("2026-12-29T10:00:00Z"));

  // #then it is the two from today
  assert.deepEqual(today, { amount: 40n * XLM, accounts: 2 });
  await fresh.drop();
});
