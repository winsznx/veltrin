import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { POOL, POSITIONS, USDC } from "@veltrin/domain/testing";
import type { Database } from "@veltrin/store/database";
import { SubmissionRejected } from "@veltrin/chains/stellar";
import { temporaryDatabase } from "@veltrin/store/testing";
import { RequestError, createQuote, prepareTransaction, submitPayment, type PaymentChain } from "./payments.ts";
import { askToCancelSchedule, cancelSchedule, confirmSchedule, createSchedule, getSchedule, vaultSchedules } from "./schedules.ts";

const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const OWNER = Keypair.random().publicKey();
const RECIPIENT = "0x8ba1f109551bd432803012645ac136ddd64dba72";
const DAY = 86_400_000;
const START = Date.parse("2026-12-24T12:00:00Z");
/** 500 USDC in the vault, Stellar units. */
const CASH = 5_000_000_000n;

/** The chains as the vault sees them. A "signed" transaction is `signer:hash`. */
function fakeChain({ owner = OWNER, refuseSends = false } = {}) {
  const sent: string[] = [];
  const consentWindows = new Map<string, Date>();
  const chain: PaymentChain = {
    readVault: async () => ({
      owner,
      situation: { pool: POOL, positions: POSITIONS, usdc: USDC, cash: CASH, forwardFee: 52_666n, creditBlockers: [], sale: null },
      prices: { checkedAt: START / 1000, ok: true, blockers: [], assets: [] },
    }),
    creditBlockers: async () => [],
    build: async (_owner, _vault, call) => ({ transaction: `unsigned:${call.method}`, hash: randomUUID() }),
    // Like the real one, the same owner, terms and time bound always build the same consent.
    buildConsent: async (consentOwner, digest, validUntil) => {
      const hash = createHash("sha256").update(`${consentOwner} ${digest.toString("hex")} ${Math.floor(validUntil.getTime() / 1000)}`).digest("hex");
      consentWindows.set(hash, validUntil);
      return { transaction: `consent:${hash}`, hash };
    },
    verify: (transaction, hash, signer) => (transaction === `${signer}:${hash}` ? null : "not signed by the owner"),
    validUntil: (transaction) => consentWindows.get(transaction.split(":")[1] ?? "") ?? null,
    buildForContract: async () => {
      throw new Error("no vault here is owned by a contract");
    },
    send: async (transaction) => {
      if (refuseSends) throw new SubmissionRejected("stale sequence number");
      sent.push(transaction);
    },
  };
  return { chain, sent };
}

let sql: Database;
let drop: () => Promise<void>;
before(async () => ({ sql, drop } = await temporaryDatabase()));
after(() => drop());

const terms = (changes: Record<string, unknown> = {}) => ({
  vault: VAULT,
  destination: "base-sepolia",
  recipient: RECIPIENT,
  amount: "25",
  everyDays: 7,
  startsOn: "2026-12-24",
  maxTotal: "100",
  memo: "Studio rent, invoice KS-0142",
  ...changes,
});

/** The owner's signature over a fake consent transaction, as the fake chain's verify expects it. */
const signedBy = (signer: string, transaction: string) => `${signer}:${transaction.split(":")[1]}`;

/** A schedule the owner asked for and signed, so its runs can be quoted. */
async function setUp(chain: PaymentChain, changes: Record<string, unknown> = {}) {
  const asked = await createSchedule(sql, chain, terms(changes), START);
  return confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, asked.transaction) }, START);
}

async function refusal(promise: Promise<unknown>): Promise<[number, string]> {
  const error = await promise.then(
    () => assert.fail("expected a refusal"),
    (caught: unknown) => caught,
  );
  assert.ok(error instanceof RequestError, String(error));
  return [error.status, error.message];
}

/** Quotes, prepares and pays the schedule's open run at `now`, signed by the owner. */
async function payRun(chain: PaymentChain, schedule: string, now: number) {
  const quote = await createQuote(sql, chain, { schedule }, now);
  const prepared = await prepareTransaction(sql, chain, quote.id, { plan: "cash" }, now);
  return { quote, paid: await submitPayment(sql, chain, { quote: quote.id, transaction: `${OWNER}:${prepared.hash}` }, now) };
}

test("a schedule is refused for an unproven chain, a past start, a limit below one run or a contract owner", async () => {
  const { chain } = fakeChain();
  const contractOwner = fakeChain({ owner: StrKey.encodeContract(Buffer.alloc(32, 7)) }).chain;

  // #then each bad term is named
  assert.match((await refusal(createSchedule(sql, chain, terms({ destination: "solana-devnet" }), START)))[1], /chain key/);
  assert.match((await refusal(createSchedule(sql, chain, terms({ startsOn: "2026-12-01" }), START)))[1], /past/);
  assert.match((await refusal(createSchedule(sql, chain, terms({ maxTotal: "10" }), START)))[1], /at least one run/);
  assert.equal((await refusal(createSchedule(sql, contractOwner, terms(), START)))[0], 422);
});

test("a run's quote takes the schedule's terms and pays from cash only unless credit was opted in", async () => {
  // #given a cash-only schedule
  const { chain } = fakeChain();
  const schedule = await setUp(chain);

  // #when its first run is quoted, with a body that tries to change the recipient and borrow
  const quote = await createQuote(sql, chain, { schedule: schedule.id, recipient: "0x000000000000000000000000000000000000dead", allowBorrow: true }, START);

  // #then the schedule's recipient, amount and run hold, and only cash can pay it
  assert.equal(quote.recipient.toLowerCase(), RECIPIENT);
  assert.equal(quote.recipientGetsAtLeast, "25.000000");
  assert.deepEqual(quote.run, { schedule: schedule.id, dueOn: "2026-12-24", memo: "Studio rent, invoice KS-0142" });
  assert.deepEqual(
    quote.plans.filter(({ feasible }) => feasible).map(({ kind }) => kind),
    ["cash"],
  );
});

test("a run pays once, however many quotes are made for it", async () => {
  // #given two quotes for the same run, both prepared before either is paid
  const { chain, sent } = fakeChain();
  const schedule = await setUp(chain);
  const first = await createQuote(sql, chain, { schedule: schedule.id }, START);
  const second = await createQuote(sql, chain, { schedule: schedule.id }, START);
  const firstTx = await prepareTransaction(sql, chain, first.id, { plan: "cash" }, START);
  const secondTx = await prepareTransaction(sql, chain, second.id, { plan: "cash" }, START);

  // #when both are signed and submitted
  await submitPayment(sql, chain, { quote: first.id, transaction: `${OWNER}:${firstTx.hash}` }, START);
  const [status] = await refusal(submitPayment(sql, chain, { quote: second.id, transaction: `${OWNER}:${secondTx.hash}` }, START));

  // #then only the first reaches the network, and the run can't be quoted again
  assert.equal(status, 409);
  assert.equal(sent.length, 1);
  assert.match((await refusal(createQuote(sql, chain, { schedule: schedule.id }, START)))[1], /already paid or on its way/);
});

test("a payment the network refused frees its run", async () => {
  // #given a run whose payment the network refused outright
  const refusing = fakeChain({ refuseSends: true }).chain;
  const schedule = await setUp(refusing);
  const { paid } = await payRun(refusing, schedule.id, START);
  assert.equal(paid.sent, "refused");

  // #then the run can be quoted and paid again
  const { paid: retried } = await payRun(fakeChain().chain, schedule.id, START);
  assert.equal(retried.sent, "sent");
});

/** What the worker records once it finds the run's burn can't land, or can't tell yet. */
const markTransfer = (transfer: string, state: "SOURCE_REJECTED" | "SOURCE_UNKNOWN") => sql`UPDATE transfers SET state = ${state} WHERE id = ${transfer}`;

test("a run whose burn expired without landing can be paid again", async () => {
  // #given a sent run whose burn the worker found expired
  const { chain } = fakeChain();
  const schedule = await setUp(chain);
  const { paid } = await payRun(chain, schedule.id, START);
  await markTransfer(paid.transfer, "SOURCE_REJECTED");

  // #when the run is quoted and paid again within its window
  const { paid: retried } = await payRun(chain, schedule.id, START + DAY);

  // #then it reaches the network
  assert.equal(retried.sent, "sent");
});

test("a run whose burn expired stops counting toward the schedule's limit", async () => {
  // #given a sent run whose burn the worker found expired
  const { chain } = fakeChain();
  const schedule = await setUp(chain);
  const { paid } = await payRun(chain, schedule.id, START);
  await markTransfer(paid.transfer, "SOURCE_REJECTED");

  // #when the schedule is read
  const shown = await getSchedule(sql, schedule.id, START);

  // #then nothing is claimed against its limit
  assert.equal(shown.claimedTotal, "0.000000");
});

test("a run whose burn may still land stays claimed", async () => {
  // #given a sent run whose burn the worker can't find yet
  const { chain } = fakeChain();
  const schedule = await setUp(chain);
  const { paid } = await payRun(chain, schedule.id, START);
  await markTransfer(paid.transfer, "SOURCE_UNKNOWN");

  // #then it can't be quoted again
  assert.match((await refusal(createQuote(sql, chain, { schedule: schedule.id }, START + DAY)))[1], /already paid or on its way/);
});

test("no run is quoted outside its window or past the schedule's limit, and a missed run shows as skipped", async () => {
  // #given a weekly schedule whose limit covers two runs, paid in its first week
  const { chain } = fakeChain();
  const schedule = await setUp(chain, { maxTotal: "50" });
  await payRun(chain, schedule.id, START);

  // #then once the first window closes, the refusal names the next due date
  assert.match((await refusal(createQuote(sql, chain, { schedule: schedule.id }, START + 4 * DAY)))[1], /next is due on 2026-12-31/);

  // #when the second week passes unsigned and the third week's run is paid
  await payRun(chain, schedule.id, START + 14 * DAY);
  const fourth = START + 21 * DAY;

  // #then the fourth would pass the limit, and the calendar shows each run for what it became
  assert.match((await refusal(createQuote(sql, chain, { schedule: schedule.id }, fourth)))[1], /past its 50.000000 USDC limit/);
  const shown = await getSchedule(sql, schedule.id, fourth);
  assert.deepEqual(
    shown.runs.map(({ dueOn, status }) => [dueOn, status]),
    [
      ["2027-01-14", "limit_reached"],
      ["2027-01-07", "paying"],
      ["2026-12-31", "skipped"],
      ["2026-12-24", "paying"],
    ],
  );
  assert.equal(shown.open, null);
});

test("the calendar previews only the runs the limit has room for", async () => {
  // #given a weekly 25 USDC schedule capped at 75, whose first run is open today
  const { chain } = fakeChain();
  const schedule = await setUp(chain, { maxTotal: "75" });

  // #when it is read today
  const view = await getSchedule(sql, schedule.id, START);

  // #then today's run and the two after it fill the limit, so only those two are previewed
  assert.equal(view.open, "2026-12-24");
  assert.deepEqual(view.upcoming, ["2026-12-31", "2027-01-07"]);
});

test("a schedule counts only once the vault's owner signs for it", async () => {
  // #given a schedule anyone could have asked for
  const { chain } = fakeChain();
  const asked = await createSchedule(sql, chain, terms({ memo: "Not the owner's idea" }), START);

  // #then it isn't listed or quoted, and a stranger's signature doesn't confirm it
  assert.equal(asked.confirmed, false);
  assert.equal((await vaultSchedules(sql, VAULT, START)).some(({ id }) => id === asked.id), false);
  assert.match((await refusal(createQuote(sql, chain, { schedule: asked.id }, START)))[1], /hasn't confirmed/);
  const stranger = Keypair.random().publicKey();
  assert.equal((await refusal(confirmSchedule(sql, chain, asked.id, { transaction: signedBy(stranger, asked.transaction) }, START)))[0], 422);

  // #when the owner signs it
  const confirmed = await confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, asked.transaction) }, START);

  // #then it's listed and can't be confirmed again
  assert.equal(confirmed.confirmed, true);
  assert.equal((await vaultSchedules(sql, VAULT, START)).some(({ id }) => id === asked.id), true);
  assert.equal((await refusal(confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, asked.transaction) }, START)))[0], 409);
});

test("a schedule confirmation signed after its ten minutes is refused", async () => {
  // #given a schedule the owner asked for
  const { chain } = fakeChain();
  const asked = await createSchedule(sql, chain, terms(), START);

  // #when the owner's signature arrives eleven minutes later
  const [status] = await refusal(confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, asked.transaction) }, START + 11 * 60_000));

  // #then the confirmation's time bound has passed, so it doesn't count
  assert.equal(status, 409);
});

test("only the vault's owner can cancel a schedule, and a cancelled one is no longer listed or quoted", async () => {
  // #given a confirmed schedule and a cancellation asked for
  const { chain } = fakeChain();
  const schedule = await setUp(chain, { memo: "Cancelled after one run" });
  const asked = await askToCancelSchedule(sql, chain, schedule.id, START);

  // #then neither a stranger's signature nor the owner's confirmation signature cancels it
  const stranger = Keypair.random().publicKey();
  assert.equal((await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(stranger, asked.transaction) }, START)))[0], 422);
  const confirmation = await createSchedule(sql, chain, terms(), START);
  assert.equal((await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, confirmation.transaction) }, START)))[0], 422);

  // #when the owner signs the cancellation
  const cancelled = await cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, asked.transaction) }, START);

  // #then it shows no open or upcoming runs, drops out of the list and can't be quoted
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.open, null);
  assert.deepEqual(cancelled.upcoming, []);
  assert.equal((await vaultSchedules(sql, VAULT, START)).some(({ id }) => id === schedule.id), false);
  assert.match((await refusal(createQuote(sql, chain, { schedule: schedule.id }, START)))[1], /cancelled/);
});

test("a stranger asking to cancel again doesn't stop the owner's cancellation", async () => {
  // #given the owner asked to cancel, then a stranger asked again a few seconds later
  const { chain } = fakeChain();
  const schedule = await setUp(chain, { memo: "Cancelled despite a stranger" });
  const ownersAsk = await askToCancelSchedule(sql, chain, schedule.id, START);
  await askToCancelSchedule(sql, chain, schedule.id, START + 5_000);

  // #when the owner sends the one they signed
  const cancelled = await cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, ownersAsk.transaction) }, START + 10_000);

  // #then the schedule stops
  assert.equal(cancelled.cancelled, true);
});

test("a cancellation whose time bound runs past ten minutes is refused", async () => {
  // #given a cancellation the owner signed with a time bound an hour out
  const { chain } = fakeChain();
  const schedule = await setUp(chain, { memo: "Cancelled with a long bound" });
  const digest = createHash("sha256").update(`cancel schedule ${schedule.id}`).digest();
  const long = await chain.buildConsent(OWNER, digest, new Date(START + 60 * 60_000));

  // #when it is sent
  const [status] = await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, long.transaction) }, START));

  // #then it is refused, since the API never asks for one that long
  assert.equal(status, 422);
});

test("a cancellation the API didn't build, or one signed after its ten minutes, is refused", async () => {
  // #given a confirmed schedule
  const { chain } = fakeChain();
  const schedule = await setUp(chain, { memo: "Cancelled too late" });

  // #when the owner signs something the API never built, then a cancellation eleven minutes after asking
  const [unasked] = await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, "consent:anything") }, START));
  const asked = await askToCancelSchedule(sql, chain, schedule.id, START);
  const [late] = await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, asked.transaction) }, START + 11 * 60_000));

  // #then both are refused and the schedule still runs
  assert.equal(unasked, 409);
  assert.equal(late, 409);
  assert.equal((await getSchedule(sql, schedule.id, START)).cancelled, false);
});
