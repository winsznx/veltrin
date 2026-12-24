/** How often a schedule can run, in days. */
export const CADENCES = [1, 7, 14, 30] as const;
export type Cadence = (typeof CADENCES)[number];

/**
 * How long a run stays open after its due date. A run nobody signed by then is skipped, never
 * paid late alongside the next one: no catch-up after downtime.
 */
export const RUN_WINDOW_DAYS = 3;

const DAY_MS = 86_400_000;

export interface Cadenced {
  /** UTC dates, YYYY-MM-DD. */
  startsOn: string;
  endsOn: string | null;
  everyDays: Cadence;
}

const toDay = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const fromDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

function dueDay(schedule: Cadenced, index: number): number | null {
  const day = toDay(schedule.startsOn) + index * schedule.everyDays;
  return schedule.endsOn !== null && day > toDay(schedule.endsOn) ? null : day;
}

/**
 * The run that may be paid at `now`, if one is open, named by its due date. That date is the run's
 * ID within its schedule, so no worker or retry can make a second run of the same period.
 */
export function openRun(schedule: Cadenced, now: Date): string | null {
  const today = Math.floor(now.getTime() / DAY_MS);
  const elapsed = today - toDay(schedule.startsOn);
  if (elapsed < 0) return null;
  const index = Math.floor(elapsed / schedule.everyDays);
  const due = dueDay(schedule, index);
  if (due === null) return null;
  const window = Math.min(RUN_WINDOW_DAYS, schedule.everyDays);
  return today - due < window ? fromDay(due) : null;
}

/** The next `count` due dates after `now`, for the calendar the owner previews. */
export function upcomingRuns(schedule: Cadenced, now: Date, count: number): string[] {
  const today = Math.floor(now.getTime() / DAY_MS);
  const first = Math.max(0, Math.floor((today - toDay(schedule.startsOn)) / schedule.everyDays) + 1);
  const dates: string[] = [];
  for (let index = first; dates.length < count; index++) {
    const due = dueDay(schedule, index);
    if (due === null) break;
    if (due > today) dates.push(fromDay(due));
  }
  return dates;
}

/** Every due date from the start up to `now`, so a run that wasn't paid can be shown as skipped. */
export function pastRuns(schedule: Cadenced, now: Date): string[] {
  const today = Math.floor(now.getTime() / DAY_MS);
  const dates: string[] = [];
  for (let index = 0; ; index++) {
    const due = dueDay(schedule, index);
    if (due === null || due > today) return dates;
    dates.push(fromDay(due));
  }
}
