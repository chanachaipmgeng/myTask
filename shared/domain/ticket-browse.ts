import { Person, Ticket, WorkflowStatus } from './models';
import { resolvePersonTeamId } from './work-views';
import { workflowStatusOf } from './workflow';

/**
 * ตัวกรองดูใบงานแบบหน้า — คน (ของฉัน / ของทีม / เลือกหลายคน) และชิปสถานะ
 * ไม่เขียนทับ Global Filter หรือสัปดาห์/ถังวันของ WorkHubFilter
 *
 * ชิปสถานะละเอียดกว่าภาพรวม cockpit (รอ / กำลังทำรวม QA / เสร็จ):
 * เปิด = ยังไม่ Done · รอเริ่ม = Backlog + Reopened · กำลังทำ = In Progress
 * (ชิปนี้บอก「เปิดซ้ำ」ในชื่อ เพราะแท็บงานรอเริ่มนับเฉพาะ Backlog — ใบเปิดซ้ำทำให้ตัวเลขไม่เท่ากัน)
 * · ตรวจ = Code Review / Ready for QA / In QA · เสร็จ = Done หรือปิดแล้ว
 * ใบที่ติด blocker แต่ยังอยู่ขั้นกำลังทำ/ตรวจ คงอยู่ในชิปขั้นนั้น
 * (ภาพรวม glance จะนับใบติดบล็อกเป็น «รอ»)
 */

export type TicketPeopleScope = 'mine' | 'team' | 'people';

export type TicketBrowseStatus = 'open' | 'upNext' | 'progress' | 'review' | 'done' | 'all';

export type TicketBrowseBucket = Exclude<TicketBrowseStatus, 'open' | 'all'>;

export const TICKET_PEOPLE_SCOPE_OPTIONS: readonly { id: TicketPeopleScope; label: string }[] = [
  { id: 'mine', label: 'เฉพาะฉัน' },
  { id: 'team', label: 'ของทีม' },
  { id: 'people', label: 'เลือกคน' },
];

export const TICKET_BROWSE_STATUS_OPTIONS: readonly { id: TicketBrowseStatus; label: string; hint: string }[] = [
  { id: 'open', label: 'เปิด', hint: 'ใบที่ยังไม่เสร็จ (ทุกขั้นยกเว้น Done)' },
  { id: 'upNext', label: 'รอเริ่ม + เปิดซ้ำ', hint: 'ใบรอเริ่ม (Backlog) + ใบเปิดซ้ำ (Reopened) · แท็บงานรอเริ่มไม่นับใบเปิดซ้ำ' },
  { id: 'progress', label: 'กำลังทำ', hint: 'In Progress' },
  { id: 'review', label: 'ตรวจ', hint: 'Code Review / Ready for QA / In QA' },
  { id: 'done', label: 'เสร็จ', hint: 'Done หรือปิดแล้ว' },
  { id: 'all', label: 'ทั้งหมด', hint: 'ทุกสถานะ' },
];

const REVIEW_STATUSES: readonly WorkflowStatus[] = ['Code Review', 'Ready for QA', 'In QA'];

/** สถานะขั้นที่ชิปส่งให้ list API กรองก่อนแบ่งหน้า — เปิด/เสร็จ/ทั้งหมดใช้ statusScope */
export function browseWorkflowStatuses(status: TicketBrowseStatus): readonly WorkflowStatus[] {
  if (status === 'progress') {
    return ['In Progress'];
  }
  if (status === 'review') {
    return REVIEW_STATUSES;
  }
  if (status === 'upNext') {
    return ['Backlog', 'Reopened'];
  }
  return [];
}

export function browseStatusFilters(
  status: TicketBrowseStatus,
): { field: 'workflowStatus'; operator: 'equal'; value: WorkflowStatus }[] {
  return browseWorkflowStatuses(status).map((value) => ({
    field: 'workflowStatus',
    operator: 'equal',
    value,
  }));
}

export function parseTicketPeopleScope(value: string): TicketPeopleScope | null {
  if (value === 'mine' || value === 'team' || value === 'people') {
    return value;
  }
  return null;
}

export function parseTicketBrowseStatus(value: string): TicketBrowseStatus | null {
  if (
    value === 'open' ||
    value === 'upNext' ||
    value === 'progress' ||
    value === 'review' ||
    value === 'done' ||
    value === 'all'
  ) {
    return value;
  }
  return null;
}

export function isTicketDone(ticket: Ticket): boolean {
  return Boolean(ticket.closed) || workflowStatusOf(ticket) === 'Done';
}

export function ticketBrowseBucket(ticket: Ticket): TicketBrowseBucket {
  if (isTicketDone(ticket)) {
    return 'done';
  }
  const status = workflowStatusOf(ticket);
  if (status === 'In Progress') {
    return 'progress';
  }
  if (REVIEW_STATUSES.includes(status)) {
    return 'review';
  }
  return 'upNext';
}

export function ticketMatchesBrowseStatus(ticket: Ticket, status: TicketBrowseStatus): boolean {
  if (status === 'all') {
    return true;
  }
  if (status === 'open') {
    return !isTicketDone(ticket);
  }
  return ticketBrowseBucket(ticket) === status;
}

/** ทีมของผู้ใช้ที่ล็อกอิน — ของทีมไม่ตามทีมใน Global Filter */
export function viewerTeamId(people: readonly Person[], selfId: string): string {
  const self = people.find((person) => person.id === selfId.trim());
  return resolvePersonTeamId(self);
}

export interface TicketBrowseQuery {
  peopleScope: TicketPeopleScope;
  personIds: readonly string[];
  status: TicketBrowseStatus;
  selfId: string;
  /** ทีมของผู้ใช้ที่ล็อกอิน สำหรับโหมดของทีม */
  teamId: string;
}

export function listBrowsePersonOptions(
  people: readonly Person[],
): { text: string; value: string }[] {
  return people
    .filter((person) => person.active !== false)
    .slice()
    .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'))
    .map((person) => ({ text: person.nickname, value: person.id }));
}

/** ของทีมชนกับทีมที่ล็อกใน Global — รายการต้องว่าง ไม่โชว์คนอีกทีมแทน */
export function browseTeamClashes(query: Pick<TicketBrowseQuery, 'peopleScope' | 'teamId'>, globalTeamId: string): boolean {
  const globalTeam = globalTeamId.trim();
  const viewerTeam = query.teamId.trim();
  return query.peopleScope === 'team' && viewerTeam.length > 0 && globalTeam.length > 0 && viewerTeam !== globalTeam;
}

export function browseAssigneeIds(
  people: readonly Person[],
  query: Pick<TicketBrowseQuery, 'peopleScope' | 'personIds' | 'selfId' | 'teamId'>,
): Set<string> {
  if (query.peopleScope === 'mine') {
    const id = query.selfId.trim();
    return id ? new Set([id]) : new Set();
  }
  if (query.peopleScope === 'people') {
    return new Set(query.personIds.map((id) => id.trim()).filter((id) => id.length > 0));
  }
  const teamId = query.teamId.trim();
  const ids = new Set<string>();
  if (!teamId) {
    const self = query.selfId.trim();
    if (self) {
      ids.add(self);
    }
    return ids;
  }
  for (const person of people) {
    if (person.active === false) {
      continue;
    }
    if (resolvePersonTeamId(person) === teamId) {
      ids.add(person.id);
    }
  }
  return ids;
}

function explicitPeopleIds(query: Pick<TicketBrowseQuery, 'peopleScope' | 'personIds'>): string[] {
  if (query.peopleScope !== 'people') {
    return [];
  }
  return query.personIds.map((id) => id.trim()).filter((id) => id.length > 0);
}

export function filterTicketsByPeople<T extends Ticket>(
  tickets: readonly T[],
  people: readonly Person[],
  query: Pick<TicketBrowseQuery, 'peopleScope' | 'personIds' | 'selfId' | 'teamId'>,
): T[] {
  if (query.peopleScope === 'people' && explicitPeopleIds(query).length === 0) {
    return [...tickets];
  }
  const allowed = browseAssigneeIds(people, query);
  if (allowed.size === 0) {
    return [];
  }
  return tickets.filter((ticket) => allowed.has((ticket.assigneeId ?? '').trim()));
}

export function filterTicketsForBrowse<T extends Ticket>(
  tickets: readonly T[],
  people: readonly Person[],
  query: TicketBrowseQuery,
): T[] {
  return filterTicketsByPeople(tickets, people, query).filter((ticket) =>
    ticketMatchesBrowseStatus(ticket, query.status),
  );
}

/**
 * งานรอเริ่มคงความหมายของหน้า:
 * ของฉัน / เลือกคน = เฉพาะ Backlog ที่มอบให้คนนั้น (ไม่มีผู้รับไม่ถูกดึงมาแทน)
 * ของทีม = Backlog ของคนในทีมผู้ใช้ + ใบที่ยังไม่มีผู้รับ
 * ถ้าของทีมชนกับทีมใน Global รายการว่าง
 */
export function filterBacklogForBrowse<T extends Ticket>(
  tickets: readonly T[],
  people: readonly Person[],
  query: TicketBrowseQuery,
  globalTeamId = '',
): T[] {
  if (browseTeamClashes(query, globalTeamId)) {
    return [];
  }
  const picked = explicitPeopleIds(query);
  if (query.peopleScope === 'people' && picked.length === 0) {
    return tickets.filter((ticket) => !ticket.closed && workflowStatusOf(ticket) === 'Backlog');
  }
  const personal = query.peopleScope === 'mine' || picked.length > 0;
  const allowed = browseAssigneeIds(people, query);
  if (personal && allowed.size === 0) {
    return [];
  }
  return tickets.filter((ticket) => {
    if (ticket.closed) {
      return false;
    }
    const assignee = (ticket.assigneeId ?? '').trim();
    const status = workflowStatusOf(ticket);
    if (!assignee) {
      return !personal;
    }
    if (!allowed.has(assignee) || status !== 'Backlog') {
      return false;
    }
    return true;
  });
}

export function countTicketBrowseStatuses(tickets: readonly Ticket[]): Record<TicketBrowseStatus, number> {
  const counts: Record<TicketBrowseStatus, number> = {
    open: 0,
    upNext: 0,
    progress: 0,
    review: 0,
    done: 0,
    all: tickets.length,
  };
  for (const ticket of tickets) {
    const bucket = ticketBrowseBucket(ticket);
    counts[bucket] += 1;
    if (bucket !== 'done') {
      counts.open += 1;
    }
  }
  return counts;
}

/** พารามิเตอร์ list API — ชิปขั้นละเอียดส่ง workflowStatus ไปกรองก่อนแบ่งหน้า */
/**
 * API people/team filter for the work hub list (/work/list). Matches workHubPeopleTickets: in the work hub
 * "ของทีม" follows the global team filter (empty = every team in the viewer's scope) instead of the viewer's
 * own team, so it never clashes with the global team.
 */
export function workHubRemoteScope(
  query: TicketBrowseQuery,
  globalTeamId: string,
  selectedAssigneeIds: readonly string[] = [],
  /** สมาชิกกลุ่ม myProject ที่เลือกบนแถบหลัก (null = ไม่ได้เลือกกลุ่ม) */
  groupPersonIds: readonly string[] | null = null,
): { teamId?: string; assigneeId?: string; assigneeIds?: string[]; emptySelection: boolean } {
  const teamId = globalTeamId.trim() || undefined;
  const selected = selectedAssigneeIds.map((id) => id.trim()).filter((id) => id.length > 0);
  if (selected.length > 0) {
    return { teamId, assigneeIds: [...new Set(selected)], emptySelection: false };
  }
  if (query.peopleScope === 'team') {
    if (groupPersonIds) {
      return groupPersonIds.length
        ? { teamId, assigneeIds: [...new Set(groupPersonIds)], emptySelection: false }
        : { teamId, emptySelection: true };
    }
    return { teamId, emptySelection: false };
  }
  const remote = browseRemoteQuery(query);
  return {
    teamId,
    ...(remote.assigneeIds?.length ? { assigneeIds: remote.assigneeIds } : {}),
    ...(remote.assigneeId ? { assigneeId: remote.assigneeId } : {}),
    emptySelection: remote.emptySelection,
  };
}

export function browseRemoteQuery(query: TicketBrowseQuery): {
  assigneeId?: string;
  assigneeIds?: string[];
  teamId?: string;
  statusScope: 'unclosed' | 'closed' | 'all';
  clientNarrows: boolean;
  emptySelection: boolean;
} {
  const statusScope: 'unclosed' | 'closed' | 'all' =
    query.status === 'all' ? 'all' : query.status === 'done' ? 'closed' : 'unclosed';
  if (query.peopleScope === 'mine') {
    return {
      assigneeId: query.selfId.trim() || undefined,
      statusScope,
      clientNarrows: false,
      emptySelection: !query.selfId.trim(),
    };
  }
  if (query.peopleScope === 'team') {
    return {
      teamId: query.teamId.trim() || undefined,
      statusScope,
      clientNarrows: false,
      emptySelection: false,
    };
  }
  const ids = explicitPeopleIds(query);
  if (ids.length === 0) {
    return { statusScope, clientNarrows: false, emptySelection: false };
  }
  if (ids.length === 1) {
    return { assigneeId: ids[0], statusScope, clientNarrows: false, emptySelection: false };
  }
  return { assigneeIds: ids, statusScope, clientNarrows: false, emptySelection: false };
}
