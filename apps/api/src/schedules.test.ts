import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Keypair, scValToNative, StrKey } from "@stellar/stellar-sdk";
import { ED25519_VERIFIER, SMART_ACCOUNT_WASM } from "@veltrin/chains/network";
import type { PolicySchedule } from "@veltrin/chains/policy";
import type { Call } from "@veltrin/chains/stellar";
import { POOL, POSITIONS, USDC } from "@veltrin/domain/testing";
import type { Database } from "@veltrin/store/database";
import { hostFunctionOf, SubmissionRejected } from "@veltrin/chains/stellar";
import { claimRun } from "@veltrin/store/schedules";
import { temporaryDatabase } from "@veltrin/store/testing";
import { RequestError, createQuote, prepareTransaction, submitPayment, type PaymentChain } from "./payments.ts";
import { schedulerSigner } from "./repay-rules.ts";
import { askToCancelSchedule, cancelSchedule, confirmSchedule, createSchedule, getSchedule, vaultSchedules, type ScheduleRules } from "./schedules.ts";

const VAULT = "CA3WDTUV3ZK5AQRJD4HECYBUBEJEF4EBPPDUN7R6EEEU2IJBU7X67CKR";
const OWNER = Keypair.random().publicKey();
const RECIPIENT = "0x8ba1f109551bd432803012645ac136ddd64dba72";
const DAY = 86_400_000;
const START = Date.parse("2026-12-24T12:00:00Z");
/** 500 USDC in the vault, Stellar units. */
const CASH = 5_000_000_000n;

/** The consent an account owner signs, which only a schedule an account owns comes with. */
function consentOf(asked: { id: string; transaction?: string }): string {
  assert.ok(asked.transaction, "this schedule came with no consent to sign");
  return asked.transaction;
}

/** The chains as the vault sees them. A "signed" transaction is `signer:hash`. */
function fakeChain({ owner = OWNER, refuseSends = false } = {}) {
  const sent: string[] = [];
  const consentWindows = new Map<string, Date>();
  const chain: PaymentChain = {
    ownerOf: async () => owner,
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
  return confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, consentOf(asked)) }, START);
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

test("a schedule is refused for an unproven chain, a past start, a limit below one run, or a contract owner where the server has no scheduler key", async () => {
  const { chain } = fakeChain();
  const contractOwner = fakeChain({ owner: StrKey.encodeContract(Buffer.alloc(32, 7)) }).chain;

  // #then each bad term is named
  assert.match((await refusal(createSchedule(sql, chain, terms({ destination: "solana-devnet" }), START)))[1], /chain key/);
  assert.match((await refusal(createSchedule(sql, chain, terms({ startsOn: "2026-12-01" }), START)))[1], /past/);
  assert.match((await refusal(createSchedule(sql, chain, terms({ maxTotal: "10" }), START)))[1], /at least one run/);
  assert.equal((await refusal(createSchedule(sql, contractOwner, terms(), START)))[0], 503);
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
  assert.equal((await refusal(confirmSchedule(sql, chain, asked.id, { transaction: signedBy(stranger, consentOf(asked)) }, START)))[0], 422);

  // #when the owner signs it
  const confirmed = await confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, consentOf(asked)) }, START);

  // #then it's listed and can't be confirmed again
  assert.equal(confirmed.confirmed, true);
  assert.equal((await vaultSchedules(sql, VAULT, START)).some(({ id }) => id === asked.id), true);
  assert.equal((await refusal(confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, consentOf(asked)) }, START)))[0], 409);
});

test("a schedule confirmation signed after its ten minutes is refused", async () => {
  // #given a schedule the owner asked for
  const { chain } = fakeChain();
  const asked = await createSchedule(sql, chain, terms(), START);

  // #when the owner's signature arrives eleven minutes later
  const [status] = await refusal(confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, consentOf(asked)) }, START + 11 * 60_000));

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
  assert.equal((await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(stranger, consentOf(asked)) }, START)))[0], 422);
  const confirmation = await createSchedule(sql, chain, terms(), START);
  assert.equal((await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, consentOf(confirmation)) }, START)))[0], 422);

  // #when the owner signs the cancellation
  const cancelled = await cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, consentOf(asked)) }, START);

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
  const cancelled = await cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, consentOf(ownersAsk)) }, START + 10_000);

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
  const [late] = await refusal(cancelSchedule(sql, chain, schedule.id, { transaction: signedBy(OWNER, consentOf(asked)) }, START + 11 * 60_000));

  // #then both are refused and the schedule still runs
  assert.equal(unasked, 409);
  assert.equal(late, 409);
  assert.equal((await getSchedule(sql, schedule.id, START)).cancelled, false);
});

const SCHEDULER = Keypair.random();
const WALLET = StrKey.encodeContract(Buffer.alloc(32, 9));
/** Base Sepolia's CCTP domain. */
const BASE_DOMAIN = 6;

/** A vault a smart account owns, with the account's rules as the policy holds them. */
function ruleChains() {
  const { chain } = fakeChain({ owner: WALLET });
  const policy = new Map<number, PolicySchedule>();
  const built: Call[] = [];
  const landed = new Map<string, { func: string; returned: unknown }>();
  const rules: ScheduleRules = {
    scheduler: schedulerSigner(SCHEDULER.publicKey()),
    chain: {
      wasmOf: async () => SMART_ACCOUNT_WASM,
      schedule: async (_wallet, ruleId) => policy.get(ruleId) ?? null,
      buildForSigners: async (call) => {
        built.push(call);
        return { func: `func:${call.method}`, auth: [`auth:${call.contract}`] };
      },
      landedCall: async (hash) => landed.get(hash) ?? null,
    },
  };
  /** The owner signs and lands `call`, which the account adds as `ruleId`, holding `held`. */
  const land = (call: Call, ruleId: number, held: PolicySchedule) => {
    const hash = randomBytes(32).toString("hex");
    landed.set(hash, { func: hostFunctionOf(call), returned: { id: ruleId } });
    policy.set(ruleId, held);
    return { ruleId, hash };
  };
  return { chain, rules, policy, built, land };
}

/** The `PayOut` schedule the account holds once its owner signs the rule a schedule asked for. */
const payOutFor = (asked: { rule: { maxBurn: string; maxFee: string; periodSeconds: number } | null }, changes: Partial<PolicySchedule> = {}): PolicySchedule => ({
  kind: "pay_out",
  vault: VAULT,
  maxAmount: BigInt(asked.rule!.maxBurn.replace(".", "")),
  periodSeconds: asked.rule!.periodSeconds,
  notBefore: Date.parse("2026-12-24T00:00:00Z") / 1000,
  scheduler: { verifier: ED25519_VERIFIER, publicKey: Buffer.from(SCHEDULER.rawPublicKey()).toString("hex") },
  payout: { recipient: RECIPIENT.slice(2).padStart(64, "0"), domain: BASE_DOMAIN, maxFee: BigInt(asked.rule!.maxFee.replace(".", "")) },
  lastPaid: null,
  ...changes,
});

test("a smart account's schedule returns the rule its owner signs, with the policy's limits for one run", async () => {
  // #given a vault a smart account owns, and Circle's fee at 0.052666 USDC
  const { chain, rules, built } = ruleChains();

  // #when a weekly 25 USDC schedule is asked for
  const asked = await createSchedule(sql, chain, terms(), START, rules);

  // #then the owner signs add_context_rule, and one run may burn the amount and three times the fee, once a week less an hour
  assert.deepEqual(
    [built[0]?.method, built[0]?.contract, asked.signedBy, asked.rule, asked.confirmed],
    ["add_context_rule", WALLET, "veltrin_scheduler", { ruleId: null, maxBurn: "25.1579980", maxFee: "0.1579980", periodSeconds: 601_200 }, false],
  );
});

test("a smart account's schedule can't use credit, since its rule only allows pay_out", async () => {
  // #given a vault a smart account owns
  const { chain, rules } = ruleChains();

  // #when the schedule opts in to credit
  const [status] = await refusal(createSchedule(sql, chain, terms({ allowCredit: true }), START, rules));

  // #then it's refused
  assert.equal(status, 422);
});

test("a smart account's schedule is listed once the chain holds exactly the rule it asked for", async () => {
  // #given the owner signed the rule, and the account holds it as rule 5
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  const added = land(built[0]!, 5, payOutFor(asked));

  // #when the schedule is confirmed with that rule id
  const confirmed = await confirmSchedule(sql, chain, asked.id, added, START, rules);

  // #then it's confirmed under rule 5
  assert.deepEqual([confirmed.confirmed, confirmed.rule?.ruleId], [true, 5]);
});

test("a rule that pays another recipient never confirms a schedule", async () => {
  // #given the account's rule names another recipient
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  const base = payOutFor(asked);
  const added = land(built[0]!, 1, { ...base, payout: { ...base.payout!, recipient: "00".repeat(12) + "dead".repeat(5) } });

  // #when the schedule is confirmed with it
  const [status] = await refusal(confirmSchedule(sql, chain, asked.id, added, START, rules));

  // #then nothing is turned on
  assert.equal(status, 422);
});

test("a rule with a higher fee cap than asked never confirms a schedule", async () => {
  // #given the account's rule allows more in fees
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  const base = payOutFor(asked);
  const added = land(built[0]!, 1, { ...base, payout: { ...base.payout!, maxFee: base.payout!.maxFee + 1n } });

  // #when the schedule is confirmed with it
  const [status] = await refusal(confirmSchedule(sql, chain, asked.id, added, START, rules));

  // #then nothing is turned on
  assert.equal(status, 422);
});

test("a confirmed smart account's schedule quotes its runs from cash", async () => {
  // #given a confirmed schedule under rule 2
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms({ memo: "Rule schedule quote" }), START, rules);
  await confirmSchedule(sql, chain, asked.id, land(built[0]!, 2, payOutFor(asked)), START, rules);

  // #when its open run is quoted on a server whose fee relay can send a contract owner's payment
  const relaying: PaymentChain = { ...chain, sponsor: async () => ({ data: { hash: randomUUID(), status: "SUCCESS" } }) };
  const quote = await createQuote(sql, relaying, { schedule: asked.id }, START);

  // #then only the cash plan can pay it
  assert.deepEqual(quote.plans.filter(({ feasible }) => feasible).map(({ kind }) => kind), ["cash"]);
});

test("cancelling a smart account's schedule asks the owner to remove its rule, and waits until the account has", async () => {
  // #given a confirmed schedule under rule 3
  const { chain, rules, policy, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms({ memo: "Rule schedule cancel" }), START, rules);
  await confirmSchedule(sql, chain, asked.id, land(built[0]!, 3, payOutFor(asked)), START, rules);

  // #when the owner asks to cancel, then confirms before and after removing the rule
  const asking = await askToCancelSchedule(sql, chain, asked.id, START, rules);
  const [early] = await refusal(cancelSchedule(sql, chain, asked.id, {}, START, rules));
  policy.delete(3);
  const cancelled = await cancelSchedule(sql, chain, asked.id, {}, START, rules);

  // #then the owner signs remove_context_rule for rule 3, and the schedule stops only once it's gone
  assert.deepEqual(
    ["func" in asking ? asking.func : null, scValToNative(built.at(-1)!.args![0]!), early, cancelled.cancelled],
    ["func:remove_context_rule", 3, 409, true],
  );
});

test("a fresh schedule with an owner's own terms can't be confirmed against the rule they already signed, so nobody re-arms its payouts", async () => {
  // #given a confirmed schedule under rule 10, and a stranger's copy of its terms with a higher total
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms({ maxTotal: "25" }), START, rules);
  const added = land(built[0]!, 10, payOutFor(asked));
  await confirmSchedule(sql, chain, asked.id, added, START, rules);
  const copy = await createSchedule(sql, chain, terms({ maxTotal: "1000000" }), START, rules);

  // #when the stranger confirms the copy with the owner's rule and transaction
  const [status] = await refusal(confirmSchedule(sql, chain, copy.id, added, START, rules));

  // #then it's refused
  assert.equal(status, 422);
});

test("a stranger's copy confirmed first neither takes the rule nor blocks the owner's own schedule", async () => {
  // #given the owner's schedule, a stranger's copy with the same terms, and the owner's rule landed as rule 11
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  const copy = await createSchedule(sql, chain, terms(), START, rules);
  const added = land(built[0]!, 11, payOutFor(asked));

  // #when the stranger confirms the copy before the owner confirms theirs
  await refusal(confirmSchedule(sql, chain, copy.id, added, START, rules));
  const confirmed = await confirmSchedule(sql, chain, asked.id, added, START, rules);

  // #then the owner's is the one on
  assert.deepEqual([confirmed.confirmed, (await getSchedule(sql, copy.id, START)).confirmed], [true, false]);
});

test("a rule id the transaction didn't return never confirms a schedule", async () => {
  // #given the owner's rule landed as rule 12, and another rule 13 with the same limits
  const { chain, rules, policy, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  const { hash } = land(built[0]!, 12, payOutFor(asked));
  policy.set(13, payOutFor(asked));

  // #when it's confirmed as rule 13
  const [status] = await refusal(confirmSchedule(sql, chain, asked.id, { ruleId: 13, hash }, START, rules));

  // #then it's refused
  assert.equal(status, 422);
});

test("a schedule waits while the network doesn't show its rule's transaction", async () => {
  // #given a schedule whose rule is on the account
  const { chain, rules, policy } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  policy.set(14, payOutFor(asked));

  // #when it's confirmed with a transaction the network doesn't show
  const [status] = await refusal(confirmSchedule(sql, chain, asked.id, { ruleId: 14, hash: "ab".repeat(32) }, START, rules));

  // #then it's told to try again
  assert.equal(status, 409);
});

test("confirming a schedule again with the rule it already has answers as confirmed, whoever confirmed it first", async () => {
  // #given a schedule already confirmed under rule 15
  const { chain, rules, built, land } = ruleChains();
  const asked = await createSchedule(sql, chain, terms(), START, rules);
  const added = land(built[0]!, 15, payOutFor(asked));
  await confirmSchedule(sql, chain, asked.id, added, START, rules);

  // #when the owner's page confirms it again
  const again = await confirmSchedule(sql, chain, asked.id, added, START, rules);

  // #then it's still the same confirmed schedule
  assert.deepEqual([again.confirmed, again.rule?.ruleId], [true, 15]);
});

/** A schedule due today whose run an API claimed and then stopped, before it recorded the payment. */
async function claimedThenStopped() {
  const { chain } = fakeChain();
  const now = Date.now();
  const asked = await createSchedule(sql, chain, terms({ startsOn: new Date(now).toISOString().slice(0, 10) }), now);
  await confirmSchedule(sql, chain, asked.id, { transaction: signedBy(OWNER, consentOf(asked)) }, now);
  const quote = await createQuote(sql, chain, { schedule: asked.id }, now);
  await claimRun(sql, asked.id, quote.run!.dueOn, quote.id);
  return { id: asked.id, now };
}

test("a run claimed by an API that stopped before recording its payment opens again once that payment could no longer land", async () => {
  // #given a claimed run with no transfer
  const { id, now } = await claimedThenStopped();

  // #when the schedule is read six minutes later
  const later = await getSchedule(sql, id, now + 6 * 60_000);

  // #then the run is open again and nothing counts toward the limit
  assert.deepEqual([later.runs[0]?.status, later.claimedTotal], ["ready", "0.000000"]);
});

test("a run claimed a moment ago stays held while its payment is being recorded", async () => {
  // #given a claimed run with no transfer yet
  const { id, now } = await claimedThenStopped();

  // #when the schedule is read a minute later
  const soon = await getSchedule(sql, id, now + 60_000);

  // #then it's still paying
  assert.equal(soon.runs[0]?.status, "paying");
});

test("a schedule to an address whose capital letters fail its checksum is refused, not rewritten", async () => {
  // #given a recipient with one letter's case changed, as a mistyped address has
  const { chain } = fakeChain();

  // #when it's asked for
  const [status, message] = await refusal(createSchedule(sql, chain, terms({ recipient: "0x8Ba1f109551bd432803012645ac136ddd64dba72" }), START));

  // #then it's refused naming the checksum
  assert.deepEqual([status, message], [400, "recipient's capital letters don't match its checksum. Copy the address again in full"]);
});
