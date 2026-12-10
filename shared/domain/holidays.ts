/** Company public-holiday calendar (synced from HRPlus, editable by admins). */

export type HolidaySource = 'hrplus' | 'manual';

export interface PublicHoliday {
  /** YYYY-MM-DD */
  date: string;
  nameTh: string;
  nameEn: string;
  source: HolidaySource;
  active: boolean;
  note: string | null;
  /** An admin changed an HRPlus day; sync no longer overwrites it. */
  locallyEdited: boolean;
  syncedAt: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

/** One holiday as HRPlus returns it, after validation. */
export interface HrPlusHoliday {
  date: string;
  nameTh: string;
  nameEn: string;
  calendarId: string | null;
}

export interface HolidaySyncResult {
  start: string;
  end: string;
  fetched: number;
  added: number;
  updated: number;
  unchanged: number;
  /** HRPlus no longer lists the day: the HRPlus row is removed. */
  removed: number;
  /** Days kept as they are: a manual day on the same date, or an HRPlus day an admin edited. */
  keptLocal: number;
}

export const HOLIDAY_SOURCE_LABEL: Record<HolidaySource, string> = {
  hrplus: 'HRPlus',
  manual: 'เพิ่มเอง',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Normalizes a DB date (Date or string) to YYYY-MM-DD. */
export function toIsoDate(raw: unknown): string {
  if (raw instanceof Date) {
    // pg returns `date` columns as local-midnight Date objects; read the local parts.
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(raw ?? '').slice(0, 10);
}

/**
 * Reads the HRPlus `/plus/employee/public-holiday` response:
 * `[{ holidayId, dateId: 'YYYY-MM-DD', tdesc, edesc }]`.
 * Skips rows without a valid date; the last row wins when a date repeats.
 */
export function parseHrPlusHolidays(raw: unknown): HrPlusHoliday[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown }).data)
      ? ((raw as { data: unknown[] }).data)
      : null;
  if (!list) {
    throw new Error('HRPlus ตอบกลับไม่ใช่รายการวันหยุด');
  }
  const byDate = new Map<string, HrPlusHoliday>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const date = String(row['dateId'] ?? '').slice(0, 10);
    if (!isIsoDate(date)) continue;
    const nameTh = String(row['tdesc'] ?? '').trim();
    const nameEn = String(row['edesc'] ?? '').trim();
    byDate.set(date, {
      date,
      nameTh: nameTh || nameEn || 'วันหยุด',
      nameEn,
      calendarId: row['holidayId'] == null ? null : String(row['holidayId']),
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Default sync window for a year: the whole year plus a few days either side,
 * like the HRPlus UI (e.g. 2025-12-28 … 2027-01-02 for 2026).
 */
export function holidaySyncRange(year: number): { start: string; end: string } {
  return { start: `${year - 1}-12-28`, end: `${year + 1}-01-02` };
}

/** Thai label for a date, e.g. "พฤ. 1 ม.ค. 2569". */
export function formatHolidayDate(date: string): string {
  if (!isIsoDate(date)) return date;
  const d = new Date(`${date}T00:00:00`);
  return d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Saturday or Sunday. */
export function isWeekendDate(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}
