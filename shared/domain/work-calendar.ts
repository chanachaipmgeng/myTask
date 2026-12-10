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
let version = 0;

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
  version += 1;
}

/** The current company holiday calendar. */
export function publicHolidays(): HolidaySet {
  return registered;
}

/** Name of a registered holiday, or null. */
export function publicHolidayName(iso: string): string | null {
  return registeredNames.get(iso.slice(0, 10)) ?? null;
}

/** Bumps whenever the calendar changes (for caches and signals). */
export function publicHolidaysVersion(): number {
  return version;
}

function utcDay(iso: string): number | null {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t).getUTCDay();
}

export function isWeekend(iso: string): boolean {
  const day = utcDay(iso);
  return day === 0 || day === 6;
}

export function isPublicHoliday(iso: string, holidays: HolidaySet = registered): boolean {
  return holidays.has(iso.slice(0, 10));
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

/** Monday..Friday of the week that contains `iso`. */
export function weekdaysOfWeek(iso: string): string[] {
  const monday = weekMonday(iso);
  return [0, 1, 2, 3, 4].map((offset) => shift(monday, offset));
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

/** Public holidays that fall on Monday–Friday of the week containing `iso`. */
export function weekdayHolidaysInWeek(iso: string, holidays: HolidaySet = registered): string[] {
  return weekdaysOfWeek(iso).filter((day) => holidays.has(day));
}
