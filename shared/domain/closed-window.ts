/**
 * ช่วงเวลาของตัวเลขใบปิด — ทุกหน้าที่เขียน「ปีนี้」ต้องนับจากกติกานี้
 * (บอร์ดเคยเขียน「เสร็จแล้ว 32 ใบ (180 วัน)」ทั้งที่ทุกใบปิดมาเกินปี)
 */
import { Ticket } from './models';

/** Most closed tickets one list sends to the browser (a full year of the whole company is about 17,000). */
export const CLOSED_LIST_MAX = 30_000;

/** วันแรก (YYYY-MM-DD) ของช่วงใบปิด: 1 ม.ค. ของปีปัจจุบัน — ใช้ทั้งสถิติและดัชนีคะแนน */
export function closedWindowStart(todayIso: string): string {
  return `${todayIso.slice(0, 4)}-01-01`;
}

export function isClosedWithinWindow(ticket: Pick<Ticket, 'closed' | 'closedOn'>, todayIso: string): boolean {
  if (!ticket.closed) {
    return false;
  }
  const closedOn = (ticket.closedOn ?? '').slice(0, 10);
  return !!closedOn && closedOn >= closedWindowStart(todayIso);
}

/** Open tickets plus the ones closed in the window; a closed ticket without a date stays. */
export function withoutOlderClosed<T extends Pick<Ticket, 'closed' | 'closedOn'>>(
  tickets: readonly T[],
  todayIso: string,
): T[] {
  return tickets.filter((t) => !t.closed || !t.closedOn || isClosedWithinWindow(t, todayIso));
}

/** YYYY-MM of a month only partly inside the window, or '' when the window starts on the 1st. */
export function partialWindowMonth(windowStart: string): string {
  return windowStart && !windowStart.endsWith('-01') ? windowStart.slice(0, 7) : '';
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
): ClosedTicketSplit {
  const start = closedWindowStart(todayIso);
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
 * ป้ายช่วงเวลาของตัวเลขใบปิด — เขียน「ปีนี้」ได้เฉพาะเมื่อทุกใบที่นับปิดในช่วงนั้นจริง
 * เช่น「32 ใบ (ปิดก่อนปีนี้ทั้งหมด)」「40 ใบ (8 ใบในปีนี้)」
 */
export function closedCountLabel(split: ClosedTicketSplit): string {
  const total = `${split.total.toLocaleString('th-TH')} ใบ`;
  if (split.total === 0) {
    return total;
  }
  if (split.older === 0) {
    return `${total} (ในปีนี้)`;
  }
  if (split.inWindow === 0) {
    return `${total} (ปิดก่อนปีนี้ทั้งหมด)`;
  }
  return `${total} (${split.inWindow.toLocaleString('th-TH')} ใบในปีนี้)`;
}

/** หมายเหตุช่วงเวลาอย่างเดียว (ไม่มีจำนวน) สำหรับวางใต้ตัวเลข */
export function closedWindowNote(split: ClosedTicketSplit): string {
  if (split.total === 0 || split.older === 0) {
    return 'ในปีนี้';
  }
  if (split.inWindow === 0) {
    return 'ปิดก่อนปีนี้ทั้งหมด';
  }
  return `${split.inWindow.toLocaleString('th-TH')} ใบในปีนี้`;
}

/** อัตรา (%) ของใบปิด — ไม่มีใบปิดในช่วง = ไม่มีค่าให้แสดง ไม่ใช่ 0% */
export function closedRateLabel(ratePercent: number, closedCount: number, digits = 0): string {
  if (closedCount <= 0 || !Number.isFinite(ratePercent)) {
    return '—';
  }
  const text = ratePercent.toFixed(digits);
  return `${digits > 0 ? text.replace(/\.0+$/, '') : text}%`;
}

export const NO_CLOSED_IN_WINDOW_HINT = 'ยังไม่มีใบปิดในปีนี้';
