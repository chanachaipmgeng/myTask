/** One person's month: hours logged, leave, company holidays and the tickets due, day by day. */
import { leaveDayFraction, leaveTypeLabel } from './leaves';
import type { EmployeeLeave, Ticket } from './models';
import { isWeekend } from './work-calendar';
import { ticketDueDay } from './work-views';
import { workflowStatusOf } from './workflow';

const DAY_MS = 86_400_000;
const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const round = (n: number) => Math.round(n * 100) / 100;

export interface DayLeave {
  label: string;
  /** Share of the day off, 0–1. */
  fraction: number;
}

/** Which days are off, and how many hours are still expected on the others. */
export interface DayOffBook {
  holidayName(date: string): string | null;
  /** Leave on a day that would have been worked; null on weekends and company holidays. */
  leaveOn(personId: string, date: string): DayLeave | null;
  targetHours(personId: string, date: string, hoursPerDay: number): number;
}

export function dayOffBook(
  holidays: readonly { date: string; name: string }[],
  leaves: readonly Pick<EmployeeLeave, 'userId' | 'leaveDate' | 'leaveType' | 'deductMd'>[],
): DayOffBook {
  const names = new Map(holidays.map((h) => [h.date, h.name]));
  const byPersonDay = new Map<string, DayLeave>();
  for (const leave of leaves) {
    const key = `${leave.userId}|${String(leave.leaveDate).slice(0, 10)}`;
    const fraction = Math.min(1, (byPersonDay.get(key)?.fraction ?? 0) + leaveDayFraction(leave.deductMd));
    if (fraction > 0) byPersonDay.set(key, { fraction, label: leaveTypeLabel(leave.leaveType) });
  }
  const isOff = (date: string) => isWeekend(date) || names.has(date);
  const leaveOn = (personId: string, date: string) => (isOff(date) ? null : (byPersonDay.get(`${personId}|${date}`) ?? null));
  return {
    holidayName: (date) => names.get(date) ?? null,
    leaveOn,
    targetHours: (personId, date, hoursPerDay) =>
      isOff(date) ? 0 : Math.max(0, hoursPerDay * (1 - (leaveOn(personId, date)?.fraction ?? 0))),
  };
}

/** The whole weeks (Monday to Sunday) that show the month `YYYY-MM`. */
export function monthGrid(month: string): { from: string; to: string } {
  const first = `${month}-01`;
  const [year, mon] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year!, mon!, 0)).toISOString().slice(0, 10);
  const mondayOffset = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  return { from: addDays(first, -mondayOffset(first)), to: addDays(last, 6 - mondayOffset(last)) };
}

export interface CalendarDueTicket {
  id: string;
  title: string;
  state: 'late' | 'open' | 'done';
}

export interface CalendarDay {
  date: string;
  holiday: string | null;
  leave: DayLeave | null;
  /** Hours expected that day. */
  target: number;
  /** Hours logged; null when they are not known (not allowed to see, not loaded, no account). */
  hours: number | null;
  ticketIds: string[];
  hasGit: boolean;
  /** `none`: nothing to judge — a day off or one they need not log, still to come, or the hours are not known. */
  status: 'full' | 'short' | 'missing' | 'none';
  due: CalendarDueTicket[];
}

export interface PersonCalendarInput {
  personId: string;
  from: string;
  to: string;
  today: string;
  hoursPerDay: number;
  /** Whether the person must log hours that day; no hours are expected of them on the others. */
  mustLog: (date: string) => boolean;
  /** Null when the hours are not known: no day is then said to be short. */
  hours: readonly { date: string; hours: number; ticketIds: string[]; hasGitlabActivity: boolean }[] | null;
  tickets: readonly Ticket[];
  dayOff: DayOffBook;
}

const DUE_ORDER = { late: 0, open: 1, done: 2 } as const;

export function buildPersonCalendar(input: PersonCalendarInput): CalendarDay[] {
  const { personId, today, dayOff } = input;
  const logged = new Map((input.hours ?? []).map((day) => [day.date, day]));
  const dueByDay = new Map<string, CalendarDueTicket[]>();
  for (const ticket of input.tickets) {
    const date = ticketDueDay(ticket);
    if (ticket.assigneeId !== personId || !date || date < input.from || date > input.to) continue;
    const done = ticket.closed || workflowStatusOf(ticket) === 'Done';
    const list = dueByDay.get(date) ?? [];
    list.push({
      id: ticket.id,
      title: ticket.title?.trim() || ticket.module || ticket.id,
      state: done ? 'done' : date < today ? 'late' : 'open',
    });
    dueByDay.set(date, list);
  }

  const days: CalendarDay[] = [];
  for (let date = input.from; date <= input.to; date = addDays(date, 1)) {
    const day = logged.get(date);
    const hours = input.hours ? (day?.hours ?? 0) : null;
    const target = input.mustLog(date) ? dayOff.targetHours(personId, date, input.hoursPerDay) : 0;
    days.push({
      date,
      holiday: dayOff.holidayName(date),
      leave: dayOff.leaveOn(personId, date),
      target,
      hours,
      ticketIds: day?.ticketIds ?? [],
      hasGit: day?.hasGitlabActivity ?? false,
      status: dayStatus(hours, target, date <= today),
      due: (dueByDay.get(date) ?? []).sort((a, b) => DUE_ORDER[a.state] - DUE_ORDER[b.state] || a.id.localeCompare(b.id)),
    });
  }
  return days;
}

function dayStatus(hours: number | null, target: number, reached: boolean): CalendarDay['status'] {
  if (hours === null) return 'none';
  if (hours > 0) return hours + 0.01 >= target ? 'full' : 'short';
  return target > 0 && reached ? 'missing' : 'none';
}

export interface CalendarSummary {
  /** Hours logged in the month; null when they are not known. */
  hours: number | null;
  /** Hours expected on the days judged so far. */
  expected: number;
  fullDays: number;
  /** Days short of their hours, with none at all or with some. */
  shortDays: number;
  leaveDays: number;
  holidays: number;
  due: number;
  late: number;
}

/** Totals of the month `YYYY-MM`; the days around it in the calendar do not count. */
export function summarizeMonth(days: readonly CalendarDay[], month: string): CalendarSummary {
  const inMonth = days.filter((day) => day.date.startsWith(month));
  const judged = inMonth.filter((day) => day.target > 0 && day.status !== 'none');
  const due = inMonth.flatMap((day) => day.due);
  const known = inMonth.some((day) => day.hours !== null);
  return {
    hours: known ? round(inMonth.reduce((sum, day) => sum + (day.hours ?? 0), 0)) : null,
    expected: round(judged.reduce((sum, day) => sum + day.target, 0)),
    fullDays: judged.filter((day) => day.status === 'full').length,
    shortDays: judged.filter((day) => day.status !== 'full').length,
    leaveDays: round(inMonth.reduce((sum, day) => sum + (day.leave?.fraction ?? 0), 0)),
    holidays: inMonth.filter((day) => day.holiday).length,
    due: due.length,
    late: due.filter((ticket) => ticket.state === 'late').length,
  };
}
