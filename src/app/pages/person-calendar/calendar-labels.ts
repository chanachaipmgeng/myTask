import type { CalendarDueTicket } from '../../../../shared/domain/person-calendar';
import { todayInBangkok } from '../../core/workflow';
import type { BadgeTone } from '../../shared/ui/badge';

export const DUE_LABEL: Record<CalendarDueTicket['state'], string> = { late: 'เลยกำหนด', open: 'ยังไม่ปิด', done: 'ปิดแล้ว' };
export const DUE_TONE: Record<CalendarDueTicket['state'], BadgeTone> = { late: 'danger', open: 'primary', done: 'success' };

const WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

/** 「พ. 16/12」 */
export function weekdayLabel(date: string): string {
  return `${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/** 「วันหยุดบริษัท: …」 or the kind of leave; '' on a working day. */
export function dayOffNote(day: { holiday: string | null; leave: { label: string; fraction: number } | null }): string {
  if (day.holiday) return `วันหยุดบริษัท: ${day.holiday}`;
  return day.leave ? `${day.leave.label}${day.leave.fraction < 1 ? ' (ครึ่งวัน)' : ''}` : '';
}

/** How the hours of a day stand against what is expected of it; null when they are not known. */
export function dayStatusBadge(day: { date: string; hours: number | null; target: number }): { label: string; tone: BadgeTone } | null {
  const { hours, target } = day;
  if (hours === null) return null;
  if (target <= 0) return hours > 0 ? { label: 'ลงในวันหยุด', tone: 'success' } : { label: 'ไม่ต้องลงเวลา', tone: 'secondary' };
  if (hours + 0.01 >= target) return { label: 'ลงครบ', tone: 'success' };
  if (day.date > todayInBangkok()) return { label: hours > 0 ? 'ลงล่วงหน้า' : 'ยังไม่ถึง', tone: 'secondary' };
  if (hours > 0) return { label: `ขาด ${Math.round((target - hours) * 10) / 10} ชม.`, tone: 'warning' };
  return { label: 'ยังไม่ลง', tone: 'warning' };
}
