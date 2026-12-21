import type { KpiPeriodType } from './kpi-snapshot';
import type { Ticket } from './models';

/**
 * เลื่อนวันที่ของชุดซีดเดโมให้ตามวันปัจจุบัน
 *
 * ชุดซีดเขียนไว้ ณ「วันอ้างอิง」คงที่ (verify และ unit test ใช้ค่านั้นเสมอ ผลจึงไม่ขึ้นกับนาฬิกา)
 * ตอนซีดฐานข้อมูลจริงให้เลื่อนทุกวันที่ไปข้างหน้าเป็น「สัปดาห์เต็ม」เท่ากันทุกช่อง — วันในสัปดาห์และ
 * ระยะห่างของทุกคู่วัน (ส่งตรงเวลา/เลื่อน/พัก) จึงเหมือนเดิมทุกประการ คะแนนรายใบไม่เปลี่ยน
 */

const DAY_MS = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const TICKET_DATE_FIELDS = [
  'closedOn',
  'firstDueOn',
  'dueOn',
  'actualStartOn',
  'devDeliveredOn',
  'readyForQaAt',
  'originalFirstDueOn',
  'pausedAt',
  'autoResumedOn',
  'receiptDate',
  'replyDate',
  'alertDate',
  'policyDate',
  'planDate',
  'cfDueDate',
] as const satisfies readonly (keyof Ticket)[];

function toMs(value: string): number {
  return Date.parse(DATE_ONLY.test(value) ? `${value}T00:00:00Z` : value);
}

/** จำนวนสัปดาห์เต็มจากวันอ้างอิงถึง `todayIso` (ปัดลง · ติดลบได้เมื่อวันนี้อยู่ก่อนวันอ้างอิง) */
export function seedWeekShift(todayIso: string, referenceIso: string): number {
  const days = Math.round((toMs(todayIso.slice(0, 10)) - toMs(referenceIso.slice(0, 10))) / DAY_MS);
  return Number.isFinite(days) ? Math.floor(days / 7) : 0;
}

/** เลื่อนวันที่ (`YYYY-MM-DD` หรือ ISO datetime) ไป `weeks` สัปดาห์ · ค่าว่างหรืออ่านไม่ได้คืนตามเดิม */
export function shiftSeedDate(value: string, weeks: number): string;
export function shiftSeedDate(value: string | null | undefined, weeks: number): string | null | undefined;
export function shiftSeedDate(value: string | null | undefined, weeks: number): string | null | undefined {
  if (!value || weeks === 0) {
    return value;
  }
  const ms = toMs(value);
  if (Number.isNaN(ms)) {
    return value;
  }
  const shifted = new Date(ms + weeks * 7 * DAY_MS).toISOString();
  if (DATE_ONLY.test(value)) {
    return shifted.slice(0, 10);
  }
  return value.includes('.') ? shifted : shifted.replace('.000Z', 'Z');
}

/** เลื่อนทุกช่องวันที่ของใบงาน (รวมส่วนแบ่งงาน) ไป `weeks` สัปดาห์ — ไม่แตะช่องที่ใช้คิดคะแนน */
export function shiftTicketDates<T extends Ticket>(ticket: T, weeks: number): T {
  if (weeks === 0) {
    return { ...ticket };
  }
  const next: T = { ...ticket };
  const dates = next as Record<(typeof TICKET_DATE_FIELDS)[number], string | null | undefined>;
  for (const field of TICKET_DATE_FIELDS) {
    if (dates[field]) {
      dates[field] = shiftSeedDate(dates[field], weeks);
    }
  }
  if (ticket.allocations?.length) {
    next.allocations = ticket.allocations.map((allocation) => ({
      ...allocation,
      allocatedDueOn: shiftSeedDate(allocation.allocatedDueOn, weeks),
      completedAt: shiftSeedDate(allocation.completedAt, weeks),
    }));
  }
  return next;
}

/**
 * แถวในฐานข้อมูลยังเป็นวันที่ของชุดซีดอยู่หรือไม่ และอยู่ที่กรอบสัปดาห์ไหน
 * คืนจำนวนสัปดาห์ที่ `stored` ล้ำหน้า `reference` เมื่อทุกช่องวันที่ต่างจากซีดด้วยจำนวนสัปดาห์เต็มค่าเดียวกัน
 * คืน `null` เมื่อมีช่องใดถูกแก้ (มี/ไม่มีค่าไม่ตรงกัน หรือห่างไม่เท่ากัน) หรือใบนั้นไม่มีวันที่ให้เลื่อน
 */
export function seedDateFrameWeeks(stored: Ticket, reference: Ticket): number | null {
  if (Boolean(stored.closed) !== Boolean(reference.closed)) {
    return null;
  }
  let frame: number | null = null;
  for (const field of TICKET_DATE_FIELDS) {
    const seedValue = reference[field] || '';
    const storedValue = stored[field] || '';
    if (!seedValue && !storedValue) {
      continue;
    }
    if (!seedValue || !storedValue) {
      return null;
    }
    const days = (toMs(storedValue) - toMs(seedValue)) / DAY_MS;
    if (!Number.isInteger(days) || days % 7 !== 0) {
      return null;
    }
    const weeks = days / 7;
    if (frame !== null && frame !== weeks) {
      return null;
    }
    frame = weeks;
  }
  return frame;
}

export interface SeedFrozenPeriod {
  periodType: KpiPeriodType;
  periodKey: string;
}

/**
 * รอบ KPI ที่ชุดซีดแช่แข็งไว้ให้ดูรายงาน: ทุกเดือนที่มีใบปิด + เดือนของ「วันนี้」
 * และไตรมาสของเดือนแรกที่มีใบปิด
 */
export function seedFrozenPeriods(
  tickets: readonly Pick<Ticket, 'closed' | 'closedOn'>[],
  todayIso: string,
): SeedFrozenPeriod[] {
  const months = new Set<string>();
  for (const ticket of tickets) {
    const closedOn = ticket.closed ? (ticket.closedOn ?? '') : '';
    if (closedOn.length >= 7) {
      months.add(closedOn.slice(0, 7));
    }
  }
  const closedMonths = [...months].sort();
  months.add(todayIso.slice(0, 7));
  const periods: SeedFrozenPeriod[] = [...months].sort().map((periodKey) => ({ periodType: 'month', periodKey }));
  const first = closedMonths[0];
  if (first) {
    const [year, month] = first.split('-');
    periods.push({ periodType: 'quarter', periodKey: `${year}-Q${Math.ceil(Number(month) / 3)}` });
  }
  return periods;
}
