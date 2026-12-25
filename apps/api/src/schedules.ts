import { createHash } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { getAddress, isAddress } from "viem";
import { evmChain, payoutChains } from "@veltrin/chains/registry";
import { CADENCES, RUN_WINDOW_DAYS, openRun, pastRuns, upcomingRuns, type Cadence } from "@veltrin/domain/schedule";
import { fundsState } from "@veltrin/domain/transfer";
import { formatUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import {
  cancelSchedule as markCancelled,
  claimedRuns,
  confirmSchedule as markConfirmed,
  createSchedule as saveSchedule,
  findSchedule,
  listSchedules,
  releaseRun,
  type ClaimedRun,
  type Schedule,
} from "@veltrin/store/schedules";
import { amount, record, refuse, text, type PaymentChain } from "./payments.ts";

const CCTP_DECIMALS = 6;
const MAX_MEMO = 120;
const MAX_RUN = 1_000_000n * 1_000_000n;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UPCOMING = 4;
const CONSENT_VALID_MS = 10 * 60_000;

const cctp = (units: bigint) => formatUnits(units, CCTP_DECIMALS);
/** What the owner's cancellation of one schedule commits to, so its signature can stop only that schedule. */
const cancelDigest = (id: string): Buffer => createHash("sha256").update(`cancel schedule ${id}`).digest();
const today = (now: number) => new Date(now).toISOString().slice(0, 10);

function date(body: Record<string, unknown>, field: string): string {
  const value = text(body, field);
  if (!DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) refuse(`${field} must be a date such as 2027-01-05`);
  return value;
}

/**
 * Saves a schedule after checking the vault exists and an account, not a contract, signs for it.
 * Anyone can ask, so it stays unlisted and unquoted until the owner signs the transaction returned
 * with it. Otherwise a stranger could put their own address in front of the owner as a run to sign.
 */
export async function createSchedule(sql: Database, chain: Pick<PaymentChain, "readVault" | "buildConsent">, input: unknown, now = Date.now()) {
  const body = record(input);
  const vault = text(body, "vault");
  if (!StrKey.isValidContract(vault)) refuse("vault must be a contract address");
  const destination = evmChain(text(body, "destination", "base-sepolia")) ?? refuse("destination must be a chain key such as base-sepolia");
  if (!payoutChains().includes(destination)) refuse(`payouts to ${destination.name} aren't offered: none has been proven yet`);
  const recipient = text(body, "recipient");
  if (!isAddress(recipient, { strict: false })) refuse("recipient must be an EVM address");
  const perRun = amount(body, "amount", CCTP_DECIMALS);
  if (perRun <= 0n || perRun > MAX_RUN) refuse("amount must be above zero and at most 1,000,000 USDC");
  const maxTotal = amount(body, "maxTotal", CCTP_DECIMALS);
  if (maxTotal < perRun) refuse("maxTotal must cover at least one run");
  const everyDays = body.everyDays;
  if (!CADENCES.includes(everyDays as Cadence)) refuse(`everyDays must be one of ${CADENCES.join(", ")}`);
  const startsOn = date(body, "startsOn");
  if (startsOn < today(now)) refuse("startsOn can't be in the past");
  const endsOn = body.endsOn === undefined || body.endsOn === null ? null : date(body, "endsOn");
  if (endsOn !== null && endsOn < startsOn) refuse("endsOn can't come before startsOn");
  const allowCredit = body.allowCredit ?? false;
  if (typeof allowCredit !== "boolean") refuse("allowCredit must be true or false");
  const memo = text(body, "memo").trim();
  if (memo.length === 0 || memo.length > MAX_MEMO) refuse(`memo must be 1 to ${MAX_MEMO} characters, saying what the payments are for`);

  const { owner } = await chain.readVault(vault, destination);
  if (!StrKey.isValidEd25519PublicKey(owner)) refuse("this vault's owner is a contract, and only an account can sign its runs", 422);
  const terms = {
    vault,
    destination: destination.key,
    recipient: getAddress(recipient),
    amount: perRun,
    everyDays: everyDays as Cadence,
    startsOn,
    endsOn,
    maxTotal,
    allowCredit: allowCredit as boolean,
    memo,
  };
  const digest = createHash("sha256")
    .update(JSON.stringify(terms, (_, value: unknown) => (typeof value === "bigint" ? value.toString() : value)))
    .digest();
  const consent = await chain.buildConsent(owner, digest, new Date(now + CONSENT_VALID_MS));
  const schedule = await saveSchedule(sql, { ...terms, consentHash: consent.hash });
  return { ...(await show(sql, schedule, now)), transaction: consent.transaction };
}

/** Lists and quotes the schedule from now on, once the transaction it came with is signed by the vault's owner. */
export async function confirmSchedule(sql: Database, chain: Pick<PaymentChain, "readVault" | "verify" | "validUntil">, id: string, input: unknown, now = Date.now()) {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (schedule.confirmedAt) refuse("this schedule is already confirmed", 409);
  const destination = evmChain(schedule.destination) ?? refuse("this schedule's chain is no longer offered", 409);
  const { owner } = await chain.readVault(schedule.vault, destination);
  const signed = text(record(input), "transaction");
  const problem = chain.verify(signed, schedule.consentHash, owner);
  if (problem) refuse(problem, 422);
  const validUntil = chain.validUntil(signed);
  if (validUntil === null || validUntil.getTime() <= now) refuse(`the time to confirm this schedule has passed. Set it up again and sign within ${CONSENT_VALID_MS / 60_000} minutes`, 409);
  if (!(await markConfirmed(sql, id))) refuse("this schedule is already confirmed", 409);
  return show(sql, (await findSchedule(sql, id))!, now);
}

/**
 * Returns a transaction for the vault's owner to sign to stop the schedule. Like the confirmation it
 * can never land, and its data entry names this schedule, so a confirmation's signature can't cancel.
 * Nothing is stored, so anyone asking again can't replace the one the owner is signing.
 */
export async function askToCancelSchedule(sql: Database, chain: Pick<PaymentChain, "readVault" | "buildConsent">, id: string, now = Date.now()) {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (!schedule.confirmedAt) refuse("this schedule was never confirmed, so there's nothing to cancel", 409);
  if (schedule.cancelledAt) refuse("this schedule is already cancelled", 409);
  const destination = evmChain(schedule.destination) ?? refuse("this schedule's chain is no longer offered", 409);
  const { owner } = await chain.readVault(schedule.vault, destination);
  const consent = await chain.buildConsent(owner, cancelDigest(schedule.id), new Date(now + CONSENT_VALID_MS));
  return { ...(await show(sql, schedule, now)), transaction: consent.transaction };
}

/**
 * Stops the schedule once the vault's owner signs a transaction from `askToCancelSchedule`. The
 * signed transaction is rebuilt from its own time bound, which must end within the next ten minutes,
 * so it is checked against what it says rather than against whichever ask came last. Paid runs stay paid.
 */
export async function cancelSchedule(
  sql: Database,
  chain: Pick<PaymentChain, "readVault" | "verify" | "validUntil" | "buildConsent">,
  id: string,
  input: unknown,
  now = Date.now(),
) {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (!schedule.confirmedAt) refuse("this schedule was never confirmed, so there's nothing to cancel", 409);
  if (schedule.cancelledAt) refuse("this schedule is already cancelled", 409);
  const destination = evmChain(schedule.destination) ?? refuse("this schedule's chain is no longer offered", 409);
  const { owner } = await chain.readVault(schedule.vault, destination);
  const signed = text(record(input), "transaction");
  const passed = `the time to cancel has passed. Ask again and sign within ${CONSENT_VALID_MS / 60_000} minutes`;
  const validUntil = chain.validUntil(signed) ?? refuse(passed, 409);
  if (validUntil.getTime() <= now) refuse(passed, 409);
  if (validUntil.getTime() > now + CONSENT_VALID_MS) refuse("the transaction differs from the one that was reviewed", 422);
  const expected = await chain.buildConsent(owner, cancelDigest(schedule.id), validUntil);
  const problem = chain.verify(signed, expected.hash, owner);
  if (problem) refuse(problem, 422);
  if (!(await markCancelled(sql, id))) refuse("this schedule is already cancelled", 409);
  return show(sql, (await findSchedule(sql, id))!, now);
}

/**
 * The runs a quote still holds. A run whose burn the worker found expired or failed can never land,
 * so it's released, stops counting toward the limit, and can be quoted again while it's open. A run
 * whose burn may still land stays held.
 */
async function heldRuns(sql: Database, schedule: string): Promise<ClaimedRun[]> {
  const claimed = await claimedRuns(sql, schedule);
  const neverLands = (run: ClaimedRun) => run.state !== null && fundsState(run.state) === "not_sent";
  await Promise.all(claimed.filter(neverLands).map((run) => releaseRun(sql, run.quote)));
  return claimed.filter((run) => !neverLands(run));
}

/** The schedule with its calendar: what fell due, what each run became, and what comes next. */
async function show(sql: Database, schedule: Schedule, now: number) {
  const claimed = await heldRuns(sql, schedule.id);
  const byDate = new Map(claimed.map((run) => [run.dueOn, run]));
  const cancelled = schedule.cancelledAt !== null;
  const due = cancelled ? null : openRun(schedule, new Date(now));
  const paid = claimed.reduce((total, run) => total + run.net, 0n);
  const withinLimit = paid + schedule.amount <= schedule.maxTotal;
  const open = due !== null && !byDate.has(due) && withinLimit ? due : null;
  const roomFor = Number((schedule.maxTotal - paid) / schedule.amount) - (open === null ? 0 : 1);
  const runs = pastRuns(schedule, new Date(now)).map((dueOn) => {
    const run = byDate.get(dueOn);
    const funds = run?.state ? fundsState(run.state) : null;
    return {
      dueOn,
      status: run ? (funds === "delivered" ? "paid" : funds === "needs_attention" ? "needs_attention" : "paying") : dueOn === open ? "ready" : dueOn === due ? "limit_reached" : "skipped",
      quote: run?.quote ?? null,
      transfer: run?.transfer ?? null,
    };
  });
  return {
    id: schedule.id,
    vault: schedule.vault,
    destination: evmChain(schedule.destination)?.name ?? schedule.destination,
    destinationChain: schedule.destination,
    recipient: schedule.recipient,
    amount: cctp(schedule.amount),
    everyDays: schedule.everyDays,
    startsOn: schedule.startsOn,
    endsOn: schedule.endsOn,
    maxTotal: cctp(schedule.maxTotal),
    claimedTotal: cctp(paid),
    funding: schedule.allowCredit ? "cash, credit or a sale" : "cash only",
    allowCredit: schedule.allowCredit,
    memo: schedule.memo,
    missedRuns: `skipped after ${RUN_WINDOW_DAYS} days, never paid late`,
    open,
    runs: runs.reverse(),
    upcoming: cancelled ? [] : upcomingRuns(schedule, new Date(now), Math.max(0, Math.min(UPCOMING, roomFor))),
    confirmed: schedule.confirmedAt !== null,
    cancelled,
    createdAt: schedule.createdAt.toISOString(),
  };
}

export async function getSchedule(sql: Database, id: string, now = Date.now()) {
  return show(sql, (await findSchedule(sql, id)) ?? refuse("no such schedule", 404), now);
}

export async function vaultSchedules(sql: Database, vault: string, now = Date.now()) {
  if (!StrKey.isValidContract(vault)) refuse("that is not a contract address");
  return Promise.all((await listSchedules(sql, vault, 50)).map((schedule) => show(sql, schedule, now)));
}

/**
 * The run a quote for this schedule pays: the one open now, if no other quote has claimed it and
 * it keeps the schedule within its limit. The claim itself happens when the payment is sent.
 */
export async function runToQuote(sql: Database, id: string, now: number): Promise<{ schedule: Schedule; dueOn: string }> {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (!schedule.confirmedAt) refuse("the vault's owner hasn't confirmed this schedule", 409);
  if (schedule.cancelledAt) refuse("the vault's owner cancelled this schedule", 409);
  const dueOn = openRun(schedule, new Date(now));
  if (dueOn === null) {
    const [next] = upcomingRuns(schedule, new Date(now), 1);
    return refuse(next ? `no run of this schedule is open now. The next is due on ${next}` : "this schedule has no runs left", 409);
  }
  const claimed = await heldRuns(sql, schedule.id);
  if (claimed.some((run) => run.dueOn === dueOn)) refuse(`the run due on ${dueOn} is already paid or on its way`, 409);
  const paid = claimed.reduce((total, run) => total + run.net, 0n);
  if (paid + schedule.amount > schedule.maxTotal) refuse(`this run would take the schedule past its ${cctp(schedule.maxTotal)} USDC limit`, 409);
  return { schedule, dueOn };
}
