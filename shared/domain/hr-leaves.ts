/** Leave records from an HR system (HRPlus /plus/absent) and how they become per-day leave. */
import { LeaveType } from './leaves';
import { HolidaySet, isWorkingDay, publicHolidays } from './work-calendar';
import { isIsoDate } from './holidays';

export interface HrLeaveRecord {
  /** HR's id for the leave request (absentid). */
  recordId: string;
  /** HR employee code (employeeId). */
  employeeId: string;
  startDate: string;
  endDate: string;
  leaveType: LeaveType;
  /** HR's own name for the type, e.g. หยุดพักผ่อนประจำปี. */
  typeLabel: string;
  /** Days HR deducts for the whole request (leave_day). */
  leaveDays: number;
  /** Hours for hourly leave (leave_hour). */
  leaveHours: number;
}

export interface HrLeavePage {
  records: HrLeaveRecord[];
  /** Rows the payload had, valid or not. */
  rawCount: number;
  totalElements: number | null;
  /** True when there is no further page. */
  last: boolean;
}

/** Working hours in one leave day, for hourly leave. */
export const HOURS_PER_LEAVE_DAY = 8;

/** HRPlus event group codes seen so far. */
const HRPLUS_TYPE_CODES: Record<string, LeaveType> = {
  F: 'VACATION',
  B: 'SICK',
  E: 'PERSONAL',
};

/** Maps an HR leave type to ours: by HRPlus code first, then by its Thai/English name. */
export function mapHrLeaveType(code: unknown, ...names: unknown[]): LeaveType {
  const byCode = HRPLUS_TYPE_CODES[String(code ?? '').trim().toUpperCase()];
  if (byCode) return byCode;
  const text = names.map((n) => String(n ?? '')).join(' ').toLowerCase();
  if (/ป่วย|sick/.test(text)) return 'SICK';
  if (/พักผ่อน|พักร้อน|vacation|annual/.test(text)) return 'VACATION';
  if (/อบรม|สัมมนา|training|seminar/.test(text)) return 'TRAINING';
  if (/กิจ|personal|business/.test(text)) return 'PERSONAL';
  return 'OTHER';
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function rowsOf(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const p = payload as Record<string, unknown>;
    for (const key of ['content', 'data', 'items', 'results']) {
      if (Array.isArray(p[key])) return p[key] as unknown[];
    }
  }
  return [];
}

/**
 * Reads one page of leave records. Accepts a Spring page ({ content, last, totalElements }) or a
 * plain array. Rows without an id, employee or valid dates are skipped. Free-text reasons are not
 * read: the scorecard only needs who is off and when.
 */
export function parseHrLeavePage(payload: unknown): HrLeavePage {
  const rows = rowsOf(payload);
  const records: HrLeaveRecord[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const type = (r['type_absent'] ?? r['typeAbsent'] ?? {}) as Record<string, unknown>;
    const startDate = text(r['start_date'] ?? r['startDate']).slice(0, 10);
    const endDate = text(r['end_date'] ?? r['endDate'] ?? startDate).slice(0, 10) || startDate;
    const employeeId = text(r['employeeId'] ?? r['employee_id'] ?? r['empId']);
    const recordId = text(r['absentid'] ?? r['absentId'] ?? r['id']) || `${employeeId}:${startDate}:${endDate}`;
    if (!employeeId || !isIsoDate(startDate) || !isIsoDate(endDate) || endDate < startDate) continue;
    const typeLabel = text(type['tdesc'] ?? r['type_name']) || text(type['edesc']);
    records.push({
      recordId,
      employeeId,
      startDate,
      endDate,
      leaveType: mapHrLeaveType(type['eventgrpid'] ?? r['type'], type['tdesc'], type['edesc'], r['type_name']),
      typeLabel,
      leaveDays: Math.max(0, num(r['leave_day'] ?? r['leaveDay'])),
      leaveHours: Math.max(0, num(r['leave_hour'] ?? r['leaveHour'])),
    });
  }
  let last = true;
  let totalElements: number | null = null;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const p = payload as Record<string, unknown>;
    if (typeof p['last'] === 'boolean') last = p['last'];
    else if (typeof p['totalPages'] === 'number' && typeof p['number'] === 'number') {
      last = (p['number'] as number) + 1 >= (p['totalPages'] as number);
    }
    if (typeof p['totalElements'] === 'number') totalElements = p['totalElements'];
  }
  return { records, rawCount: rows.length, totalElements, last };
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Days off for one request: its working days (weekends and company holidays skipped), each a full
 * day, except that the request's total (leave_day, or leave_hour ÷ 8) caps it — a half-day
 * request gives 0.5, and 1.5 days over two dates gives 1 + 0.5.
 */
export function expandHrLeave(
  record: HrLeaveRecord,
  holidays: HolidaySet = publicHolidays(),
): { date: string; deductMd: number }[] {
  const days: string[] = [];
  for (let d = record.startDate, guard = 0; d <= record.endDate && guard < 400; d = addDays(d, 1), guard += 1) {
    if (isWorkingDay(d, holidays)) days.push(d);
  }
  if (days.length === 0) return [];
  const total =
    record.leaveDays > 0
      ? record.leaveDays
      : record.leaveHours > 0
        ? record.leaveHours / HOURS_PER_LEAVE_DAY
        : days.length;
  let left = Math.min(total, days.length);
  const out: { date: string; deductMd: number }[] = [];
  for (const date of days) {
    if (left <= 0.001) break;
    const share = Math.round(Math.min(1, left) * 100) / 100;
    out.push({ date, deductMd: share });
    left -= share;
  }
  return out;
}
