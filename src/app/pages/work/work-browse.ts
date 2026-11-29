import { Person, Ticket } from '../../../../shared/domain/models';
import {
  TicketBrowseQuery,
  filterBacklogForBrowse,
  filterTicketsByPeople,
  ticketMatchesBrowseStatus,
} from '../../../../shared/domain/ticket-browse';
import { workflowStatusOf } from '../../../../shared/domain/workflow';
import { WorkFilterOptions, filterWorkTickets } from '../../../../shared/domain/work-views';

/** รหัสผู้รับจาก Global/ฮับ — ว่างหมายถึงยังไม่ล็อกคน */
export function assigneeSelection(options: WorkFilterOptions): string[] {
  const many = (options.assigneeIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0);
  if (many.length) {
    return [...new Set(many)];
  }
  const one = options.assigneeId?.trim() ?? '';
  return one ? [one] : [];
}

/** สัปดาห์/ถังวัน/ค้นหา/ทีมจากฮับยังอยู่ — คนที่เลือกบน Global มากรองทีหลัง */
export function workHubBaseOptions(options: WorkFilterOptions): WorkFilterOptions {
  return { ...options, assigneeId: undefined, assigneeIds: undefined, statusScope: 'all' };
}

export function workHubBaseTickets(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options: WorkFilterOptions,
): Ticket[] {
  return filterWorkTickets(tickets, { ...workHubBaseOptions(options), people });
}

export function workHubPeopleTickets(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options: WorkFilterOptions,
  query: TicketBrowseQuery,
): Ticket[] {
  const base = workHubBaseTickets(tickets, people, options);
  const selected = assigneeSelection(options);
  if (selected.length) {
    const allowed = new Set(selected);
    return base.filter((ticket) => allowed.has((ticket.assigneeId ?? '').trim()));
  }
  const picked = query.personIds.map((id) => id.trim()).filter((id) => id.length > 0);
  if (query.peopleScope === 'mine' || (query.peopleScope === 'people' && picked.length > 0)) {
    return filterTicketsByPeople(base, people, query);
  }
  return base;
}

export function workHubBrowsedTickets(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options: WorkFilterOptions,
  query: TicketBrowseQuery,
): Ticket[] {
  return workHubPeopleTickets(tickets, people, options, query).filter((ticket) =>
    ticketMatchesBrowseStatus(ticket, query.status),
  );
}

/** มีคนที่เลือกจาก Global แล้วใช้ชุดนั้น — ว่างจึงกลับไปแถบดูใบงานของหน้า */
export function workHubBacklogTickets(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options: WorkFilterOptions,
  query: TicketBrowseQuery,
  globalTeamId = '',
): Ticket[] {
  const base = workHubBaseTickets(tickets, people, options);
  const selected = assigneeSelection(options);
  if (selected.length) {
    const allowed = new Set(selected);
    return base.filter((ticket) => {
      if (ticket.closed) return false;
      return allowed.has((ticket.assigneeId ?? '').trim()) && workflowStatusOf(ticket) === 'Backlog';
    });
  }
  const picked = query.personIds.map((id) => id.trim()).filter((id) => id.length > 0);
  if (query.peopleScope === 'mine' || (query.peopleScope === 'people' && picked.length > 0)) {
    return filterBacklogForBrowse(base, people, query, globalTeamId);
  }
  return base.filter((ticket) => !ticket.closed && workflowStatusOf(ticket) === 'Backlog');
}
