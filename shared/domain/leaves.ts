/** Employee leave types and how leave + holidays reduce a person's weekly capacity. */
import type { EmployeeLeave } from './models';
import { HolidaySet, isWeekend, publicHolidays, weekMonday, weekdaysOfWeek } from './work-calendar';

/**
 * PUBLIC_HOLIDAY is a per-person day off recorded as leave (legacy, or a holiday only some people
 * get). Company-wide holidays live in the holiday calendar instead and are not leave.
 */
export const LEAVE_TYPES = ['VACATION', 'SICK', 'PERSONAL', 'TRAINING', 'PUBLIC_HOLIDAY', 'OTHER'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = {
  VACATION: 'ลาพักร้อน',
  SICK: 'ลาป่วย',
  PERSONAL: 'ลากิจ',
  TRAINING: 'อบรม/สัมมนา',
  PUBLIC_HOLIDAY: 'วันหยุด (รายคน)',
  OTHER: 'ลาอื่นๆ',
};

/** Other spellings seen in stored rows and HR systems. */
const LEAVE_TYPE_ALIASES: Record<string, LeaveType> = {
  ANNUAL: 'VACATION',
  VACATION: 'VACATION',
  SICK: 'SICK',
  PERSONAL: 'PERSONAL',
  BUSINESS: 'PERSONAL',
  TRAINING: 'TRAINING',
  PUBLIC_HOLIDAY: 'PUBLIC_HOLIDAY',
  HOLIDAY: 'PUBLIC_HOLIDAY',
  OTHER: 'OTHER',
};

/** Canonical leave type, or null when the value is not one we know. */
export function normalizeLeaveType(raw: unknown): LeaveType | null {
  const key = String(raw ?? '').trim().toUpperCase();
  return LEAVE_TYPE_ALIASES[key] ?? null;
}

export function leaveTypeLabel(raw: unknown): string {
  const type = normalizeLeaveType(raw);
  return type ? LEAVE_TYPE_LABEL[type] : String(raw ?? '');
}

/** A leave row counts at most one day; half a day is 0.5. */
export function leaveDayFraction(deductMd: unknown): number {
  const n = Number(deductMd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(1, n);
}

export interface WeekDeductions {
  /** Monday of the week. */
  week: string;
  /** Leave days on working days (0–5, halves allowed). */
  leaveDays: number;
  /** Company holidays on Monday–Friday plus per-person holiday leave. */
  holidayDays: number;
  /** Company holiday dates on Monday–Friday of the week. */
  holidayDates: string[];
}

/**
 * One person's leave days on working days of [fromDate, toDate] (inclusive): weekends and company
 * holidays count nothing, and a date counts at most one day (halves allowed). Per-person holiday
 * rows (PUBLIC_HOLIDAY) count as days off too.
 */
export function leaveDaysInRange(
  personLeaves: readonly Pick<EmployeeLeave, 'leaveDate' | 'deductMd'>[],
  fromDate: string,
  toDate: string,
  holidays: HolidaySet = publicHolidays(),
): number {
  const byDate = new Map<string, number>();
  for (const leave of personLeaves) {
    const date = String(leave.leaveDate ?? '').slice(0, 10);
    if (!date || date < fromDate || date > toDate || isWeekend(date) || holidays.has(date)) continue;
    const fraction = leaveDayFraction(leave.deductMd);
    if (fraction > 0) byDate.set(date, Math.min(1, (byDate.get(date) ?? 0) + fraction));
  }
  let days = 0;
  for (const value of byDate.values()) days += value;
  return days;
}

/**
 * What reduces one person's capacity in the week containing `day`:
 * - company holidays on Monday–Friday (for everyone)
 * - that person's leave on the remaining working days, at most one day per date
 * Leave on a weekend or on a company holiday counts nothing (the day was off anyway).
 */
export function weekDeductions(
  personLeaves: readonly Pick<EmployeeLeave, 'leaveDate' | 'leaveType' | 'deductMd'>[],
  day: string,
  holidays: HolidaySet = publicHolidays(),
): WeekDeductions {
  const weekdays = weekdaysOfWeek(day);
  const holidayDates = weekdays.filter((d) => holidays.has(d));
  const inWeek = new Set(weekdays);
  const leaveByDate = new Map<string, number>();
  const personalHolidayByDate = new Map<string, number>();
  for (const leave of personLeaves) {
    const date = String(leave.leaveDate ?? '').slice(0, 10);
    if (!inWeek.has(date) || isWeekend(date) || holidays.has(date)) continue;
    const fraction = leaveDayFraction(leave.deductMd);
    if (fraction <= 0) continue;
    const target = normalizeLeaveType(leave.leaveType) === 'PUBLIC_HOLIDAY' ? personalHolidayByDate : leaveByDate;
    target.set(date, Math.min(1, (target.get(date) ?? 0) + fraction));
  }
  let leaveDays = 0;
  let personalHolidays = 0;
  for (const date of inWeek) {
    const off = personalHolidayByDate.get(date) ?? 0;
    personalHolidays += off;
    leaveDays += Math.min(1 - off, leaveByDate.get(date) ?? 0);
  }
  return {
    week: weekMonday(day),
    leaveDays,
    holidayDays: holidayDates.length + personalHolidays,
    holidayDates,
  };
}
