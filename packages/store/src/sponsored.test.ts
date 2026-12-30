import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Database } from "./database.ts";
import { deployedBySponsor, releaseSponsorship, reserveSponsorship, settleSponsorship, sponsoredToday, type SponsorCaps } from "./sponsored.ts";
import { temporaryDatabase } from "../test/temporary-database.ts";

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const caps: SponsorCaps = { perDay: 1_000n, perHour: 100, perContractPerHour: 100 };
const booking = (contract = randomUUID(), maxFee = 100n) => ({ hash: randomUUID(), contract, maxFee, validUntil: new Date("2026-12-28T12:00:00Z") });
const at = (iso: string) => new Date(iso);

test("a booking that would take the day's fees past the cap is refused", async () => {
  // #given 900 stroops booked in the last day under a 1,000 stroop cap
  const contract = randomUUID();
  const day = { ...caps, perDay: 1_000n };
  const fresh = await temporaryDatabase();
  for (let i = 0; i < 9; i += 1) await reserveSponsorship(fresh.sql, booking(contract), day, at("2026-12-28T10:00:00Z"));

  // #when one more 100 stroop booking and then a 200 stroop one ask
  const fits = await reserveSponsorship(fresh.sql, booking(contract), day, at("2026-12-28T11:00:00Z"));
  const over = await reserveSponsorship(fresh.sql, booking(contract), day, at("2026-12-28T11:00:01Z"));

  // #then the first fits exactly and the next is refused for the day
  assert.deepEqual([fits, over], [null, "day"]);
  await fresh.drop();
});

test("a settled fee counts in place of the most it could have cost", async () => {
  // #given a database of its own with a 300 stroop booking that the ledger charged 50 for
  const fresh = await temporaryDatabase();
  const first = booking(undefined, 300n);
  await reserveSponsorship(fresh.sql, first, caps, at("2026-12-28T10:00:00Z"));
  await settleSponsorship(fresh.sql, first.hash, { charged: 50n, succeeded: true }, at("2026-12-28T10:00:05Z"));

  // #when the day's spending is read
  const today = await sponsoredToday(fresh.sql, at("2026-12-28T12:00:00Z"));

  // #then it is the 50 charged, for one transaction
  assert.deepEqual(today, { stroops: 50n, count: 1 });
  await fresh.drop();
});

test("fees from more than a day ago no longer count against the cap", async () => {
  // #given a database of its own whose whole cap was spent 25 hours ago
  const fresh = await temporaryDatabase();
  await reserveSponsorship(fresh.sql, booking(undefined, 1_000n), caps, at("2026-12-27T10:00:00Z"));

  // #when a booking asks now
  const refused = await reserveSponsorship(fresh.sql, booking(), caps, at("2026-12-28T11:00:00Z"));

  // #then it fits
  assert.equal(refused, null);
  await fresh.drop();
});

test("past the hourly count for one contract, that contract is refused and others are not", async () => {
  // #given two bookings for one contract in the last hour, under a cap of two per contract
  const busy = randomUUID();
  const perContract = { ...caps, perContractPerHour: 2 };
  await reserveSponsorship(sql, booking(busy, 1n), perContract, at("2026-12-28T10:10:00Z"));
  await reserveSponsorship(sql, booking(busy, 1n), perContract, at("2026-12-28T10:20:00Z"));

  // #when that contract and another each ask
  const asked = [
    await reserveSponsorship(sql, booking(busy, 1n), perContract, at("2026-12-28T10:30:00Z")),
    await reserveSponsorship(sql, booking(randomUUID(), 1n), perContract, at("2026-12-28T10:30:00Z")),
  ];

  // #then only the busy contract is refused
  assert.deepEqual(asked, ["contract", null]);
});

test("past the hourly count for all contracts, any contract is refused", async () => {
  // #given a database of its own with two bookings in the last hour, under a cap of two an hour
  const fresh = await temporaryDatabase();
  const hourly = { ...caps, perHour: 2 };
  await reserveSponsorship(fresh.sql, booking(), hourly, at("2026-12-28T10:10:00Z"));
  await reserveSponsorship(fresh.sql, booking(), hourly, at("2026-12-28T10:20:00Z"));

  // #when a new contract asks inside the hour and another after it
  const inside = await reserveSponsorship(fresh.sql, booking(), hourly, at("2026-12-28T10:30:00Z"));
  const afterHour = await reserveSponsorship(fresh.sql, booking(), hourly, at("2026-12-28T11:20:01Z"));

  // #then the first is refused for the hour and the second fits
  assert.deepEqual([inside, afterHour], ["hour", null]);
  await fresh.drop();
});

test("two bookings at once can't both take the last of the day's cap", async () => {
  // #given a database of its own with room for one more 100 stroop booking
  const fresh = await temporaryDatabase();
  const tight = { ...caps, perDay: 100n };

  // #when two ask at the same moment
  const asked = await Promise.all([
    reserveSponsorship(fresh.sql, booking(), tight, at("2026-12-28T10:00:00Z")),
    reserveSponsorship(fresh.sql, booking(), tight, at("2026-12-28T10:00:00Z")),
  ]);

  // #then one fits and the other is refused
  assert.deepEqual(asked.sort(), ["day", null].sort());
  await fresh.drop();
});

test("a booking the network never accepted is forgotten, and a settled one is kept", async () => {
  // #given a database of its own with one unsettled booking and one settled
  const fresh = await temporaryDatabase();
  const dropped = booking();
  const landed = booking();
  await reserveSponsorship(fresh.sql, dropped, caps, at("2026-12-28T10:00:00Z"));
  await reserveSponsorship(fresh.sql, landed, caps, at("2026-12-28T10:00:00Z"));
  await settleSponsorship(fresh.sql, landed.hash, { charged: 40n, succeeded: true }, at("2026-12-28T10:00:05Z"));

  // #when both are released
  await releaseSponsorship(fresh.sql, dropped.hash);
  await releaseSponsorship(fresh.sql, landed.hash);

  // #then only the settled one still counts
  assert.deepEqual(await sponsoredToday(fresh.sql, at("2026-12-28T11:00:00Z")), { stroops: 40n, count: 1 });
  await fresh.drop();
});

test("a deployment that landed names the contract it creates", async () => {
  // #given a deployment booked with the contract it creates, and settled
  const deployment = { ...booking(), deployed: `C${randomUUID()}` };
  await reserveSponsorship(sql, deployment, caps, at("2026-12-28T10:00:00Z"));
  await settleSponsorship(sql, deployment.hash, { charged: 40n, succeeded: true }, at("2026-12-28T10:00:05Z"));

  // #when the relay is asked whether it deployed that contract and another
  const found = [await deployedBySponsor(sql, deployment.deployed), await deployedBySponsor(sql, `C${randomUUID()}`)];

  // #then only the one it booked is its own
  assert.deepEqual(found, [true, false]);
});

test("a deployment that failed on the ledger, or one nobody has answered for, isn't the relay's", async () => {
  // #given one deployment that landed and failed, and one still unanswered
  const failed = { ...booking(), deployed: `C${randomUUID()}` };
  const unanswered = { ...booking(), deployed: `C${randomUUID()}` };
  await reserveSponsorship(sql, failed, caps, at("2026-12-28T10:00:00Z"));
  await reserveSponsorship(sql, unanswered, caps, at("2026-12-28T10:00:00Z"));
  await settleSponsorship(sql, failed.hash, { charged: 40n, succeeded: false }, at("2026-12-28T10:00:05Z"));

  // #when the relay is asked whether it deployed them
  const found = [await deployedBySponsor(sql, failed.deployed), await deployedBySponsor(sql, unanswered.deployed)];

  // #then neither counts
  assert.deepEqual(found, [false, false]);
});
