/**
 * ช่วงเวลาของตัวเลขใบปิด — ทุกหน้าที่เขียน「180 วัน」ต้องนับจากกติกานี้
 * (บอร์ดเคยเขียน「เสร็จแล้ว 32 ใบ (180 วัน)」ทั้งที่ทุกใบปิดมาเกินปี)
 */
import { Ticket } from './models';

/** ช่วงใบปิดที่ใช้คิดตัวเลขทีม (ตรงกับ GET /api/cockpit/closed-tickets) */
export const CLOSED_WINDOW_DAYS = 180;

function shiftDay(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** วันแรก (YYYY-MM-DD) ของช่วงใบปิดย้อนหลัง `days` วัน */
export function closedWindowStart(todayIso: string, days: number = CLOSED_WINDOW_DAYS): string {
  return shiftDay(todayIso, -days);
}

export function isClosedWithinWindow(
  ticket: Pick<Ticket, 'closed' | 'closedOn'>,
  todayIso: string,
  days: number = CLOSED_WINDOW_DAYS,
): boolean {
  if (!ticket.closed) {
    return false;
  }
  const closedOn = (ticket.closedOn ?? '').slice(0, 10);
  return !!closedOn && closedOn >= closedWindowStart(todayIso, days);
}

/** ใบปิดที่ server ส่งมาให้ พร้อมขอบเขตคนและวันแรกของช่วง */
export interface ClosedTicketList {
  people: ReadonlySet<string>;
  tickets: readonly Ticket[];
  /** First day (YYYY-MM-DD) of the server's closed window. */
  windowStart: string;
}

/**
 * The browser's tickets plus the closed ones only the server has. The browser's copy wins (it is
 * live: closed, reopened or edited during the visit). Closed tickets older than the window are
 * dropped for covered people, so everyone is counted over the same window.
 */
export function mergeClosedTickets(local: readonly Ticket[], remote: ClosedTicketList): Ticket[] {
  const kept = local.filter(
    (t) => !(t.closed && remote.people.has(t.assigneeId) && t.closedOn && t.closedOn.slice(0, 10) < remote.windowStart),
  );
  const localIds = new Set(local.map((t) => t.id));
  return [...kept, ...remote.tickets.filter((t) => remote.people.has(t.assigneeId) && !localIds.has(t.id))];
}

export interface ClosedTicketSplit {
  total: number;
  inWindow: number;
  older: number;
}

/** แบ่งใบที่เสร็จแล้ว (ผู้เรียกกรองมาแล้ว) ตามวันปิด: ในช่วง / เก่ากว่าช่วง (ไม่มีวันปิดนับเป็นเก่ากว่า) */
export function splitDoneByWindow(
  doneTickets: readonly Pick<Ticket, 'closedOn'>[],
  todayIso: string,
  days: number = CLOSED_WINDOW_DAYS,
): ClosedTicketSplit {
  const start = closedWindowStart(todayIso, days);
  let inWindow = 0;
  for (const ticket of doneTickets) {
    const closedOn = (ticket.closedOn ?? '').slice(0, 10);
    if (closedOn && closedOn >= start) {
      inWindow += 1;
    }
  }
  return { total: doneTickets.length, inWindow, older: doneTickets.length - inWindow };
}

/**
 * ป้ายช่วงเวลาของตัวเลขใบปิด — เขียน「180 วัน」ได้เฉพาะเมื่อทุกใบที่นับปิดในช่วงนั้นจริง
 * เช่น「32 ใบ (ปิดเกิน 180 วันทั้งหมด)」「40 ใบ (8 ใบใน 180 วันล่าสุด)」
 */
export function closedCountLabel(split: ClosedTicketSplit, days: number = CLOSED_WINDOW_DAYS): string {
  const total = `${split.total.toLocaleString('th-TH')} ใบ`;
  if (split.total === 0) {
    return total;
  }
  if (split.older === 0) {
    return `${total} (ใน ${days} วันล่าสุด)`;
  }
  if (split.inWindow === 0) {
    return `${total} (ปิดเกิน ${days} วันทั้งหมด)`;
  }
  return `${total} (${split.inWindow.toLocaleString('th-TH')} ใบใน ${days} วันล่าสุด)`;
}

/** หมายเหตุช่วงเวลาอย่างเดียว (ไม่มีจำนวน) สำหรับวางใต้ตัวเลข */
export function closedWindowNote(split: ClosedTicketSplit, days: number = CLOSED_WINDOW_DAYS): string {
  if (split.total === 0 || split.older === 0) {
    return `ใน ${days} วันล่าสุด`;
  }
  if (split.inWindow === 0) {
    return `ปิดเกิน ${days} วันทั้งหมด`;
  }
  return `${split.inWindow.toLocaleString('th-TH')} ใบใน ${days} วันล่าสุด`;
}

/** อัตรา (%) ของใบปิด — ไม่มีใบปิดในช่วง = ไม่มีค่าให้แสดง ไม่ใช่ 0% */
export function closedRateLabel(ratePercent: number, closedCount: number, digits = 0): string {
  if (closedCount <= 0 || !Number.isFinite(ratePercent)) {
    return '—';
  }
  const text = ratePercent.toFixed(digits);
  return `${digits > 0 ? text.replace(/\.0+$/, '') : text}%`;
}

export const NO_CLOSED_IN_WINDOW_HINT = `ยังไม่มีใบปิดใน ${CLOSED_WINDOW_DAYS} วันล่าสุด`;
