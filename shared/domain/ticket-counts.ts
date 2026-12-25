/**
 * ตัวนับใบงานที่ทุกหน้าใช้ร่วมกัน — 「ใบเปิดของทีม」「ยังไม่มีผู้รับ」「ใบปิดในช่วง」
 * แต่ละหน้าเคยนับเองจนตัวเลขไม่ตรงกัน (ชิป /work 14 · รายการ 12 · ป้าย Sidebar 12)
 */
import { Person, Ticket, Track } from './models';
import { isTicketDone } from './ticket-browse';
import { resolvePersonTeamId } from './work-views';

/** ค่าสายงานที่เก็บจริงในใบงาน (รวม alias) */
export const TICKET_TRACK_VALUES: readonly Track[] = ['Implement', 'IMP', 'RD', 'RND', 'QA', 'UXBA', 'SUP', 'INFRA'];

export type TicketAssigneeState = 'assigned' | 'unassigned' | 'unknown';

/** ใบที่ยังไม่มีผู้รับจริง ๆ (ช่องผู้รับว่าง) — ใบที่ผู้รับไม่อยู่ในรายชื่อไม่นับ */
export function isUnassignedTicket(ticket: Pick<Ticket, 'assigneeId'>): boolean {
  return !(ticket.assigneeId ?? '').trim();
}

/** `unknown` = มีรหัสผู้รับ แต่ไม่อยู่ในรายชื่อที่ผู้ใช้เห็น (ปิดใช้งาน / นอกขอบเขต / รหัสผิด) */
export function ticketAssigneeState(
  assigneeId: string | null | undefined,
  knownPeopleIds: { has(id: string): boolean },
): TicketAssigneeState {
  const id = (assigneeId ?? '').trim();
  if (!id) {
    return 'unassigned';
  }
  return knownPeopleIds.has(id) ? 'assigned' : 'unknown';
}

export const UNASSIGNED_LABEL = 'ยังไม่มีผู้รับ';

/** ชื่อผู้รับสำหรับการ์ด/แถว — ไม่เรียกใบที่มีผู้รับนอกรายชื่อว่า「ยังไม่มีผู้รับ」 */
export function ticketAssigneeLabel(
  assigneeId: string | null | undefined,
  names: { get(id: string): string | undefined },
): string {
  const id = (assigneeId ?? '').trim();
  if (!id) {
    return UNASSIGNED_LABEL;
  }
  return names.get(id) ?? `${id} (ไม่อยู่ในรายชื่อ)`;
}

/**
 * ทีมของใบงาน: ทีมของผู้รับ — ถ้ายังไม่มีผู้รับ หรือผู้รับไม่อยู่ในรายชื่อ ใช้ทีมของสายงานบนใบ
 * (กติกาเดียวกับ filterWorkTickets ที่ฮับ /work ใช้)
 */
export function ticketTeamId(ticket: Pick<Ticket, 'assigneeId' | 'track'>, peopleById: ReadonlyMap<string, Person>): string {
  const person = ticket.assigneeId ? peopleById.get(ticket.assigneeId) : undefined;
  return resolvePersonTeamId(person, ticket.track);
}

/** สายงานที่ใบ「ไม่มีเจ้าของ」จะถูกนับเข้าทีมเหล่านี้ — ให้เซิร์ฟเวอร์กรองได้ตรงกับหน้าจอ */
export function unownedTicketTracksForTeams(teamIds: readonly string[]): Track[] {
  const teams = new Set(teamIds.map((id) => id.trim()).filter(Boolean));
  return TICKET_TRACK_VALUES.filter((track) => teams.has(resolvePersonTeamId(undefined, track)));
}

export interface TeamOpenTicketCount {
  /** ใบเปิดของทีม = มีผู้รับในทีม + ยังไม่มีเจ้าของ */
  total: number;
  /** ใบเปิดที่มีผู้รับเป็นคนในทีม */
  assigned: number;
  /** ใบเปิดในสายงานของทีมที่ยังไม่มีผู้รับ หรือผู้รับไม่อยู่ในรายชื่อ */
  unowned: number;
}

/**
 * ใบเปิดของทีม — นิยามเดียวสำหรับชิป「เปิด」บน /work ป้าย Sidebar และตัวเลขใบเปิดบนแดชบอร์ด
 * `teamIds` ว่าง = ไม่จำกัดทีม
 */
export function countTeamOpenTickets(
  tickets: readonly Ticket[],
  people: readonly Person[],
  teamIds: readonly string[],
): TeamOpenTicketCount {
  const teams = new Set(teamIds.map((id) => id.trim()).filter(Boolean));
  const active = people.filter((person) => person.active !== false);
  const peopleById = new Map(active.map((person) => [person.id, person]));
  const count: TeamOpenTicketCount = { total: 0, assigned: 0, unowned: 0 };
  for (const ticket of tickets) {
    if (isTicketDone(ticket)) {
      continue;
    }
    if (teams.size > 0 && !teams.has(ticketTeamId(ticket, peopleById))) {
      continue;
    }
    count.total += 1;
    if (ticketAssigneeState(ticket.assigneeId, peopleById) === 'assigned') {
      count.assigned += 1;
    } else {
      count.unowned += 1;
    }
  }
  return count;
}

/** 「13 ใบ + 1 ใบยังไม่มีผู้รับ」— ให้ตัวเลขใบเปิดของสมาชิกกระทบยอดกับชิป「เปิด」ได้ */
export function unownedOpenNote(unowned: number): string {
  return unowned > 0 ? `+${unowned.toLocaleString('th-TH')} ใบยังไม่มีผู้รับ` : '';
}

/**
 * ใบเปิดที่ยังไม่มีเจ้าของในทีมของคนกลุ่มนี้ — สำหรับหน้าที่นับใบงานตามคน (ภาพรวมทุกสายงาน ผลงานทีม ตารางคะแนน)
 * ใช้เขียนหมายเหตุให้ตัวเลขกระทบยอดกับชิป「เปิด」ของ /work ได้
 * คืน 0 เมื่อกลุ่มคนไม่ครบทั้งทีม (เลือกดูรายคน) เพราะใบไม่มีเจ้าของเป็นของทั้งทีม ไม่ใช่ของคนที่เลือก
 */
export function countUnownedOpenForPeople(
  tickets: readonly Ticket[],
  allPeople: readonly Person[],
  scopedPeople: readonly Person[],
): number {
  const active = allPeople.filter((person) => person.active !== false);
  const scopedIds = new Set(scopedPeople.map((person) => person.id));
  const teams = new Set(scopedPeople.map((person) => resolvePersonTeamId(person)));
  if (teams.size === 0) {
    return 0;
  }
  const wholeTeams = active.every((person) => !teams.has(resolvePersonTeamId(person)) || scopedIds.has(person.id));
  if (!wholeTeams) {
    return 0;
  }
  return countTeamOpenTickets(tickets, active, [...teams]).unowned;
}

/** ป้ายจำนวนบนเมนูที่กาง — โชว์จำนวนจริง มีจุลภาคหลักพัน */
export function formatSidebarCount(count: number): string {
  return Math.max(0, Math.floor(count)).toLocaleString('th-TH');
}

/** ป้ายบนแถบไอคอนพับ กว้างไม่พอสำหรับหลักพัน — เกิน 99 ขึ้น 99+ */
export function formatSidebarRailCount(count: number): string {
  const n = Math.max(0, Math.floor(count));
  return n > 99 ? '99+' : String(n);
}
