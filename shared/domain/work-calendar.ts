/**
 * Company work calendar: Monday–Friday minus public holidays.
 *
 * The holiday set is process-wide (one company calendar). The server loads it from
 * `public_holidays` (HolidayCalendarService) and the web app from /api/bootstrap. Until it is
 * loaded the calendar is weekends-only, which is also what scripts and unit tests get.
 * Every helper takes an optional `holidays` set so a caller (or a test) can pass its own.
 *
 * No imports from other domain files: workflow.ts, work-views.ts, policy-sla.ts and
 * capacity.ts all depend on this one.
 */

export type HolidaySet = ReadonlySet<string>;

let registered: Set<string> = new Set();
let registeredNames: Map<string, string> = new Map();

/** Replaces the company holiday calendar (active days only, YYYY-MM-DD). */
export function setPublicHolidays(days: Iterable<string | { date: string; name?: string }>): void {
  const next = new Set<string>();
  const names = new Map<string, string>();
  for (const day of days) {
    const date = typeof day === 'string' ? day : day.date;
    const iso = String(date ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    next.add(iso);
    if (typeof day !== 'string' && day.name) names.set(iso, day.name);
  }
  registered = next;
  registeredNames = names;
}

/** The current company holiday calendar. */
export function publicHolidays(): HolidaySet {
  return registered;
}

/** Name of a registered holiday, or null. */
export function publicHolidayName(iso: string): string | null {
  return registeredNames.get(iso.slice(0, 10)) ?? null;
}

function utcDay(iso: string): number | null {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t).getUTCDay();
}

export function isWeekend(iso: string): boolean {
  const day = utcDay(iso);
  return day === 0 || day === 6;
}

/** Monday–Friday and not a public holiday. */
export function isWorkingDay(iso: string, holidays: HolidaySet = registered): boolean {
  const day = utcDay(iso);
  if (day === null || day === 0 || day === 6) return false;
  return !holidays.has(iso.slice(0, 10));
}

function shift(iso: string, days: number): string {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10);
}

/** Monday of the ISO week that contains `iso`. */
export function weekMonday(iso: string): string {
  const day = utcDay(iso);
  if (day === null) return iso.slice(0, 10);
  return shift(iso, day === 0 ? -6 : 1 - day);
}

/**
 * Whole weeks a delivery came after the week it was promised for: any day of the promised week is on time.
 * The one rule behind the on-time points, for the board and the myProject sync alike.
 */
export function weeksLate(dueOn: string | null | undefined, deliveredOn: string | null | undefined): number {
  if (!dueOn || !deliveredOn) return 0;
  const weeks = (Date.parse(weekMonday(deliveredOn)) - Date.parse(weekMonday(dueOn))) / (7 * 86_400_000);
  return Number.isNaN(weeks) ? 0 : Math.max(0, Math.round(weeks));
}

/** Monday..Friday of the week that contains `iso`. */
export function weekdaysOfWeek(iso: string): string[] {
  const monday = weekMonday(iso);
  return [0, 1, 2, 3, 4].map((offset) => shift(monday, offset));
}

const DAY_MS = 86_400_000;

/** Weekdays (Mon–Fri) from 1970-01-01, a Thursday, up to and including day number `n`. */
function weekdaysUpTo(n: number): number {
  const sinceMonday = n + 3; // Monday 1969-12-29 is day 0
  const weeks = Math.floor(sinceMonday / 7);
  return weeks * 5 + Math.min(5, sinceMonday - weeks * 7 + 1);
}

/**
 * How many working days there are in [from, to], both ends included. Computed, not walked: it runs for
 * every open ticket read from the database, and some of those are years overdue.
 */
export function countWorkingDays(from: string, to: string, holidays: HolidaySet = registered): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 0;
  let days = weekdaysUpTo(end / DAY_MS) - weekdaysUpTo(start / DAY_MS - 1);
  for (const holiday of holidays) {
    if (holiday >= from && holiday <= to && !isWeekend(holiday)) days--;
  }
  return days;
}

/** Working days in [from, to], both ends included. */
export function workingDaysInRange(from: string, to: string, holidays: HolidaySet = registered): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return out;
  for (let t = start; t <= end; t += 86_400_000) {
    const iso = new Date(t).toISOString().slice(0, 10);
    if (isWorkingDay(iso, holidays)) out.push(iso);
  }
  return out;
}
