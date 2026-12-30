import assert from "node:assert/strict";
import { test } from "node:test";
import type { Invoice, Schedule } from "../../lib/api.ts";
import { upNext } from "./up-next.ts";

const QUIET = { inTransit: { out: "0", in: "0", count: 0 }, rule: null, paused: false };
const RULE = { repayBps: 3000, reserveBps: 1000, maxRepay: "50" };

const schedule = (amount: string, open: string | null, upcoming: string[], signedBy: Schedule["signedBy"] = "owner"): Schedule =>
  ({ signedBy, amount, open, upcoming, recipient: "0x84ae5c09d4c9ba3e43af5e8f8bd5ad2c3d7c98c7" }) as Schedule;
const invoice = (amount: string, status: Invoice["status"]): Invoice => ({ amount, status }) as Invoice;

test("a quiet vault with no rule says only where income waits", () => {
  // #given nothing moving, no schedules, no invoices and no rule
  // #when the next steps are read
  const lines = upNext(QUIET, [], []);
  // #then the one line is about income
  assert.deepEqual(lines, [{ key: "income", text: "No rule yet. Income waits at its invoice address until you set how it splits." }]);
});

test("payments moving now come first, naming only the sides that move", () => {
  // #given one payment going out and none coming in
  const position = { ...QUIET, inTransit: { out: "25.5", in: "0", count: 1 } };
  // #when the next steps are read
  const [first] = upNext(position, [], []);
  // #then the outgoing side alone is named
  assert.equal(first?.text, "1 payment is moving now: 25.50 USDC out.");
});

test("the soonest scheduled payment is named, and one that is due now asks for a signature", () => {
  // #given a schedule due later and one due now
  const later = schedule("5", null, ["2027-01-09", "2027-01-16"]);
  const now = schedule("12.5", "2027-01-02", ["2027-01-30"]);
  // #when the next steps are read
  const line = upNext(QUIET, [later, now], []).find(({ key }) => key === "scheduled");
  // #then the one due now is named
  assert.equal(line?.text, "Scheduled: 12.50 USDC to 0x84ae…98c7 is due now. It waits for your signature.");
});

test("a run the scheduler key pays doesn't ask the owner to sign", () => {
  // #given a passkey vault's schedule with a run due now, which Veltrin's scheduler key pays
  const now = schedule("12.5", "2027-01-02", [], "veltrin_scheduler");
  // #when the next steps are read
  const line = upNext(QUIET, [now], []).find(({ key }) => key === "scheduled");
  // #then the line names who pays it
  assert.equal(line?.text, "Scheduled: 12.50 USDC to 0x84ae…98c7 is due now. Veltrin's scheduler key pays it from the vault's cash.");
});

test("a scheduled payment that isn't due yet names its day", () => {
  // #given one schedule whose next run is on 9 January
  // #when the next steps are read
  const line = upNext(QUIET, [schedule("5", null, ["2027-01-09"])], []).find(({ key }) => key === "scheduled");
  // #then the day is named as a calendar day
  assert.equal(line?.text, "Scheduled: 5.00 USDC to 0x84ae…98c7 on 9 Jan 2027.");
});

test("an ended schedule with nothing upcoming is left out", () => {
  // #given a schedule with no open run and no upcoming ones
  // #when the next steps are read
  const keys = upNext(QUIET, [schedule("5", null, [])], []).map(({ key }) => key);
  // #then only the income line is there
  assert.deepEqual(keys, ["income"]);
});

test("invoices still waiting are counted and summed, paid ones aren't", () => {
  // #given two invoices waiting and one paid
  const list = [invoice("10", "open"), invoice("2.5000001", "partly_paid"), invoice("99", "paid")];
  // #when the next steps are read
  const line = upNext(QUIET, [], list).find(({ key }) => key === "invoices");
  // #then the two waiting are summed exactly
  assert.equal(line?.text, "2 invoices wait to be paid, 12.50 USDC in all.");
});

test("a rule names each share of the next payment in", () => {
  // #given a rule that repays 30% and reserves 10%
  // #when the next steps are read
  const line = upNext({ ...QUIET, rule: RULE }, [], []).at(-1);
  // #then the three shares are named
  assert.equal(line?.text, "Each payment in splits by your rule: 30% repays debt, 10% goes to reserve, 60% comes to you.");
});

test("a paused rule says income waits", () => {
  // #given a paused rule
  // #when the next steps are read
  const line = upNext({ ...QUIET, rule: RULE, paused: true }, [], []).at(-1);
  // #then it says income waits until the rule resumes
  assert.equal(line?.text, "Your rule is paused. Income waits at its invoice address until you resume it.");
});

test("a rule whose repay cap is zero says nothing is repaid and where that share goes", () => {
  // #given a rule that repays 30% up to nothing and reserves 10%
  // #when the next steps are read
  const line = upNext({ ...QUIET, rule: { ...RULE, maxRepay: "0" } }, [], []).at(-1);
  // #then the repay share is counted as the owner's, as the contract pays it
  assert.equal(line?.text, "Your rule's repay cap is 0, so each payment in repays nothing: 10% goes to reserve and 90% comes to you.");
});
