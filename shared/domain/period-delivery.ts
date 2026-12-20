import type { Ticket } from './models';
import type { HolidaySet } from './work-calendar';
import { shiftIsoDay } from './work-views';
import { workingDaysBetween } from './workflow';

/**
 * MD a person closed in a period against their weekly quota over the same working days.
 *
 * PersonScore.planRawPct divides every MD closed since the start of the data by a single week's
 * quota (e.g. 162 MD / 4 MD = 4,056 %), so it cannot be shown as "plan delivery". This helper
 * is for display only: it does not change the score formula.
 */
export interface PeriodDelivery {
  fromDate: string;
  toDate: string;
  workingDays: number;
  closedMd: number;
  closedCount: number;
  quotaMd: number;
  /** null when there is no quota to compare with (no working days or no planned MD). */
  pct: number | null;
}

export function periodDelivery(
  personId: string,
  plannedMdPerWeek: number,
  tickets: readonly Ticket[],
  range: { fromDate: string; toDate: string },
  today: string,
  holidays?: HolidaySet,
): PeriodDelivery {
  const fromDate = range.fromDate;
  const toDate = range.toDate && range.toDate < today ? range.toDate : today;
  const days = fromDate && fromDate <= toDate ? (workingDaysBetween(shiftIsoDay(fromDate, -1), toDate, holidays) ?? 0) : 0;
  let closedMd = 0;
  let closedCount = 0;
  for (const ticket of tickets) {
    const closedOn = ticket.closedOn ?? '';
    if (!ticket.closed || !closedOn || closedOn < fromDate || closedOn > toDate) {
      continue;
    }
    if (ticket.isSplitEffort) {
      const mine = (ticket.allocations ?? []).filter((a) => a.userId === personId);
      if (mine.length === 0) continue;
      closedMd += mine.reduce((sum, a) => sum + (a.actualMd ?? 0), 0);
    } else if (ticket.assigneeId === personId) {
      closedMd += ticket.actualMd ?? 0;
    } else {
      continue;
    }
    closedCount += 1;
  }
  const quotaMd = Math.max(0, plannedMdPerWeek) * (days / 5);
  return {
    fromDate,
    toDate,
    workingDays: days,
    closedMd: Math.round(closedMd * 100) / 100,
    closedCount,
    quotaMd: Math.round(quotaMd * 100) / 100,
    pct: quotaMd > 0 ? (closedMd / quotaMd) * 100 : null,
  };
}
