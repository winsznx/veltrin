import { createHash, randomUUID } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { getAddress, isAddress } from "viem";
import { SMART_ACCOUNT_WASM } from "@veltrin/chains/network";
import { addPayOutRule, DAY_SECONDS, removeRule, type ExternalSigner } from "@veltrin/chains/policy";
import { evmChain, payoutChains } from "@veltrin/chains/registry";
import { hostFunctionOf, type Call } from "@veltrin/chains/stellar";
import { evmRecipient, toStellarUnits } from "@veltrin/chains/vault";
import { CADENCES, RUN_WINDOW_DAYS, openRun, pastRuns, upcomingRuns, type Cadence } from "@veltrin/domain/schedule";
import { fundsState } from "@veltrin/domain/transfer";
import { formatUnits } from "@veltrin/domain/units";
import type { Database } from "@veltrin/store/database";
import {
  cancelSchedule as markCancelled,
  claimedRuns,
  confirmRuleSchedule as markRuleConfirmed,
  confirmSchedule as markConfirmed,
  createSchedule as saveSchedule,
  findSchedule,
  listSchedules,
  releaseRun,
  type ClaimedRun,
  type NewSchedule,
  type Schedule,
  type ScheduleRule,
} from "@veltrin/store/schedules";
import { amount, record, refuse, text, type PaymentChain } from "./payments.ts";
import type { RepayRuleChain } from "./repay-rules.ts";

const CCTP_DECIMALS = 6;
const MAX_MEMO = 120;
const MAX_RUN = 1_000_000n * 1_000_000n;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UPCOMING = 4;
const CONSENT_VALID_MS = 10 * 60_000;

const STELLAR_DECIMALS = 7;
/** A run is claimed after its transaction is built, and that lives two minutes at most, so an unrecorded payment can't land this long after. */
const UNRECORDED_MS = 5 * 60_000;
const TRANSACTION_HASH = /^[0-9a-f]{64}$/;
/**
 * The name a schedule's rule shows on the owner's account, ending in the last 12 digits of the
 * schedule's id. The owner signs the name with the rule, so two schedules with the same terms never
 * ask for the same rule. The account refuses a name over 20 characters.
 */
const ruleName = (schedule: string): string => `Payout ${schedule.slice(-12)}`;
/** Times the quoted Circle fee one run may allow, so a fee that rises a little doesn't stop the schedule. */
const RULE_FEE_HEADROOM = 3n;
/** The policy's least time between runs is the cadence less an hour, so a run paid a few minutes late never pushes the next one back. */
const RULE_SLACK_SECONDS = 3600;

export interface ScheduleRuleReads {
  /** The one host function a transaction ran, in base64 XDR, and what it returned, or null if the network doesn't show it succeeding. */
  landedCall(hash: string): Promise<{ func: string; returned: unknown } | null>;
}

/**
 * What a schedule for a vault a smart account owns needs: Veltrin's scheduler key, which the account's
 * rule names, and the chain reads that check the rule. `scheduler` is null on a server without one.
 */
export interface ScheduleRules {
  chain: Pick<RepayRuleChain, "wasmOf" | "schedule" | "buildForSigners"> & ScheduleRuleReads;
  scheduler: ExternalSigner | null;
}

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
 * Saves a schedule after checking the vault exists. Anyone can ask, so it stays unlisted and unquoted
 * until the owner signs what's returned with it. Otherwise a stranger could put their own address in
 * front of the owner as a run to sign. An account owner signs a consent and then each run. A smart
 * account's owner signs a rule that lets Veltrin's scheduler key make the runs, within its limits.
 */
export async function createSchedule(
  sql: Database,
  chain: Pick<PaymentChain, "readVault" | "buildConsent">,
  input: unknown,
  now = Date.now(),
  rules: ScheduleRules | null = null,
) {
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
  const { owner, situation } = await chain.readVault(vault, destination);
  if (StrKey.isValidContract(owner)) return createRuleSchedule(sql, rules, owner, terms, destination.domain, situation.forwardFee, now);
  const digest = createHash("sha256")
    .update(JSON.stringify(terms, (_, value: unknown) => (typeof value === "bigint" ? value.toString() : value)))
    .digest();
  const consent = await chain.buildConsent(owner, digest, new Date(now + CONSENT_VALID_MS));
  const schedule = await saveSchedule(sql, { ...terms, consentHash: consent.hash });
  return { ...(await show(sql, schedule, now)), transaction: consent.transaction };
}

/** The rule a smart account's owner signs, and the schedule saved unconfirmed until the chain shows that rule. */
async function createRuleSchedule(
  sql: Database,
  rules: ScheduleRules | null,
  wallet: string,
  terms: Omit<NewSchedule, "consentHash" | "rule">,
  domain: number,
  forwardFee: bigint,
  now: number,
) {
  const { chain, scheduler } = signing(rules);
  if (terms.allowCredit) refuse("a passkey account's schedule pays from the vault's cash only: its rule lets Veltrin's scheduler key call pay_out and nothing else", 422);
  if ((await chain.wasmOf(wallet)) !== SMART_ACCOUNT_WASM) refuse("this vault's owner is a contract Veltrin can't schedule payments for", 422);
  const maxFee = toStellarUnits(forwardFee) * RULE_FEE_HEADROOM;
  const rule = {
    wallet,
    maxAmount: toStellarUnits(terms.amount) + maxFee,
    maxFee,
    periodSeconds: terms.everyDays * DAY_SECONDS - RULE_SLACK_SECONDS,
    notBefore: new Date(`${terms.startsOn}T00:00:00Z`),
    ruleId: null,
  };
  const id = randomUUID();
  const call = ruleCall({ id, vault: terms.vault, recipient: terms.recipient, rule }, domain, scheduler);
  let built;
  try {
    built = await chain.buildForSigners(call);
  } catch (error) {
    console.error(error);
    return refuse("the network would refuse this schedule's rule now. Try again", 409);
  }
  const schedule = await saveSchedule(sql, { ...terms, id, consentHash: "", rule });
  return { ...(await show(sql, schedule, now)), func: built.func, auth: built.auth };
}

function signing(rules: ScheduleRules | null): { chain: ScheduleRules["chain"]; scheduler: ExternalSigner } {
  return rules?.scheduler ? { chain: rules.chain, scheduler: rules.scheduler } : refuse("schedules for a vault a passkey account owns are off on this server", 503);
}

/** The account's call that adds this one schedule's rule. */
function ruleCall({ id, vault, recipient, rule }: { id: string; vault: string; recipient: string; rule: ScheduleRule }, domain: number, scheduler: ExternalSigner): Call {
  return addPayOutRule(rule.wallet, ruleName(id), {
    vault,
    recipient: getAddress(recipient),
    domain,
    maxAmount: rule.maxAmount,
    maxFee: rule.maxFee,
    periodSeconds: rule.periodSeconds,
    notBefore: rule.notBefore.getTime() / 1000,
    scheduler,
  });
}

const addedRuleId = (returned: unknown): unknown => (typeof returned === "object" && returned !== null && "id" in returned ? returned.id : null);

/**
 * Lists the schedule once the chain shows the transaction `hash` adding the very rule this schedule
 * asked for, as the account's rule `ruleId`. Anyone can create a schedule with an owner's public terms
 * and call this, so the terms matching isn't enough: only the call the owner signed for this schedule
 * names it.
 */
async function confirmScheduleRule(sql: Database, rules: ScheduleRules | null, schedule: Schedule, input: unknown, now: number) {
  const { chain, scheduler } = signing(rules);
  const rule = schedule.rule!;
  const body = record(input);
  const ruleId = body.ruleId;
  if (typeof ruleId !== "number" || !Number.isInteger(ruleId) || ruleId < 0) refuse("ruleId must be the account's context rule id");
  const destination = evmChain(schedule.destination) ?? refuse("this schedule's chain is no longer offered", 409);
  if (schedule.confirmedAt) return !schedule.cancelledAt && rule.ruleId === ruleId ? show(sql, schedule, now) : refuse("this schedule is already confirmed", 409);
  const hash = text(body, "hash");
  if (!TRANSACTION_HASH.test(hash)) refuse("hash must be the hash of the transaction that added the rule");
  const landed = (await chain.landedCall(hash)) ?? refuse("the network doesn't show that transaction succeeding yet. Try again in a few seconds", 409);
  if (landed.func !== hostFunctionOf(ruleCall({ ...schedule, rule }, destination.domain, scheduler)) || addedRuleId(landed.returned) !== ruleId)
    refuse("that transaction didn't add the rule this schedule asked for. Nothing was turned on", 422);
  const onChain = await chain.schedule(rule.wallet, ruleId as number);
  const matches =
    onChain !== null &&
    onChain.kind === "pay_out" &&
    onChain.vault === schedule.vault &&
    onChain.maxAmount === rule.maxAmount &&
    onChain.periodSeconds === rule.periodSeconds &&
    onChain.notBefore === rule.notBefore.getTime() / 1000 &&
    onChain.scheduler.verifier === scheduler.verifier &&
    onChain.scheduler.publicKey === Buffer.from(scheduler.publicKey).toString("hex") &&
    onChain.payout?.recipient === Buffer.from(evmRecipient(schedule.recipient as `0x${string}`)).toString("hex") &&
    onChain.payout.domain === destination.domain &&
    onChain.payout.maxFee === rule.maxFee;
  if (!matches) refuse("the account's rule isn't the one asked for here. Nothing was turned on", 422);
  if (!(await markRuleConfirmed(sql, schedule.id, ruleId as number))) refuse("this schedule is already confirmed or cancelled, or another one has that rule", 409);
  return show(sql, (await findSchedule(sql, schedule.id))!, now);
}

/** Lists and quotes the schedule from now on, once the transaction it came with is signed by the vault's owner. */
export async function confirmSchedule(
  sql: Database,
  chain: Pick<PaymentChain, "readVault" | "verify" | "validUntil">,
  id: string,
  input: unknown,
  now = Date.now(),
  rules: ScheduleRules | null = null,
) {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (schedule.rule) return confirmScheduleRule(sql, rules, schedule, input, now);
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
export async function askToCancelSchedule(
  sql: Database,
  chain: Pick<PaymentChain, "readVault" | "buildConsent">,
  id: string,
  now = Date.now(),
  rules: ScheduleRules | null = null,
) {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (!schedule.confirmedAt) refuse("this schedule was never confirmed, so there's nothing to cancel", 409);
  if (schedule.cancelledAt) refuse("this schedule is already cancelled", 409);
  if (schedule.rule) {
    // A smart account cancels by removing the rule, one signature that takes away all the scheduler key could do.
    const reads = rules?.chain ?? refuse("schedules for a vault a passkey account owns are off on this server", 503);
    let built;
    try {
      built = await reads.buildForSigners(removeRule(schedule.rule.wallet, schedule.rule.ruleId!));
    } catch (error) {
      console.error(error);
      return refuse("the network would refuse this now. Try again", 409);
    }
    return { ...(await show(sql, schedule, now)), func: built.func, auth: built.auth };
  }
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
  rules: ScheduleRules | null = null,
) {
  const schedule = (await findSchedule(sql, id)) ?? refuse("no such schedule", 404);
  if (!schedule.confirmedAt) refuse("this schedule was never confirmed, so there's nothing to cancel", 409);
  if (schedule.cancelledAt) refuse("this schedule is already cancelled", 409);
  if (schedule.rule) {
    const reads = rules?.chain ?? refuse("schedules for a vault a passkey account owns are off on this server", 503);
    if ((await reads.schedule(schedule.rule.wallet, schedule.rule.ruleId!)) !== null) refuse("the account still has this schedule's rule. Remove it from your account first", 409);
    if (!(await markCancelled(sql, id))) refuse("this schedule is already cancelled", 409);
    return show(sql, (await findSchedule(sql, id))!, now);
  }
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
 * so it's released, stops counting toward the limit, and can be quoted again while it's open. So is
 * one claimed by an API that stopped before recording the payment, since a payment is recorded before
 * it's sent. A run whose burn may still land stays held.
 */
async function heldRuns(sql: Database, schedule: string, now: number): Promise<ClaimedRun[]> {
  const claimed = await claimedRuns(sql, schedule);
  const neverLands = (run: ClaimedRun) => (run.state === null ? now - run.claimedAt.getTime() > UNRECORDED_MS : fundsState(run.state) === "not_sent");
  await Promise.all(claimed.filter(neverLands).map((run) => releaseRun(sql, run.quote)));
  return claimed.filter((run) => !neverLands(run));
}

/** The schedule with its calendar: what fell due, what each run became, and what comes next. */
async function show(sql: Database, schedule: Schedule, now: number) {
  const claimed = await heldRuns(sql, schedule.id, now);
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
    signedBy: schedule.rule ? "veltrin_scheduler" : "owner",
    rule: schedule.rule && {
      ruleId: schedule.rule.ruleId,
      maxBurn: formatUnits(schedule.rule.maxAmount, STELLAR_DECIMALS),
      maxFee: formatUnits(schedule.rule.maxFee, STELLAR_DECIMALS),
      periodSeconds: schedule.rule.periodSeconds,
    },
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
  const claimed = await heldRuns(sql, schedule.id, now);
  if (claimed.some((run) => run.dueOn === dueOn)) refuse(`the run due on ${dueOn} is already paid or on its way`, 409);
  const paid = claimed.reduce((total, run) => total + run.net, 0n);
  if (paid + schedule.amount > schedule.maxTotal) refuse(`this run would take the schedule past its ${cctp(schedule.maxTotal)} USDC limit`, 409);
  return { schedule, dueOn };
}
