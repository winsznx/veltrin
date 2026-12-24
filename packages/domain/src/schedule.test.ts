import assert from "node:assert/strict";
import { test } from "node:test";
import { openRun, pastRuns, upcomingRuns, type Cadenced } from "./schedule.ts";

const weekly: Cadenced = { startsOn: "2026-12-01", endsOn: null, everyDays: 7 };
const at = (date: string, time = "12:00:00") => new Date(`${date}T${time}Z`);

test("a run opens on its due date and stays open for three days", () => {
  // #then the run due on 8 December is open from that midnight until the 11th
  assert.equal(openRun(weekly, at("2026-12-08", "00:00:00")), "2026-12-08");
  assert.equal(openRun(weekly, at("2026-12-10", "23:59:59")), "2026-12-08");
  assert.equal(openRun(weekly, at("2026-12-11")), null);
});

test("a missed run is skipped, never paid late next to the next one", () => {
  // #given a week the owner didn't sign
  // #when the next due date comes
  // #then only the new run is open
  assert.equal(openRun(weekly, at("2026-12-15")), "2026-12-15");
});

test("a daily schedule has one run open at a time", () => {
  // #given a schedule that runs every day
  const daily: Cadenced = { startsOn: "2026-12-01", endsOn: null, everyDays: 1 };

  // #then each day's window closes when the next opens
  assert.equal(openRun(daily, at("2026-12-05")), "2026-12-05");
});

test("nothing is due before the start or after the end", () => {
  // #given a schedule that ends on 15 December
  const ending: Cadenced = { ...weekly, endsOn: "2026-12-15" };

  // #then there is no run before it starts or once it has ended
  assert.equal(openRun(weekly, at("2026-11-30")), null);
  assert.equal(openRun(ending, at("2026-12-22")), null);
  assert.deepEqual(upcomingRuns(ending, at("2026-12-09"), 5), ["2026-12-15"]);
});

test("the calendar lists the coming due dates and the past ones in order", () => {
  // #then the owner sees what comes next and what already fell due
  assert.deepEqual(upcomingRuns(weekly, at("2026-12-08"), 3), ["2026-12-15", "2026-12-22", "2026-12-29"]);
  assert.deepEqual(upcomingRuns(weekly, at("2026-11-20"), 2), ["2026-12-01", "2026-12-08"]);
  assert.deepEqual(pastRuns(weekly, at("2026-12-16")), ["2026-12-01", "2026-12-08", "2026-12-15"]);
});
