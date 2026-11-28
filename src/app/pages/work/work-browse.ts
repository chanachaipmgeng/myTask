import { Person, Ticket } from '../../../../shared/domain/models';
import {
  TicketBrowseQuery,
  filterTicketsByPeople,
  filterTicketsForBrowse,
} from '../../../../shared/domain/ticket-browse';
import { WorkFilterOptions, filterWorkTickets } from '../../../../shared/domain/work-views';

/** สัปดาห์/ถังวัน/ค้นหา/ทีมจากฮับยังอยู่ — คนกับสถานะเป็นของแถบดูใบงาน */
export function workHubBaseOptions(options: WorkFilterOptions): WorkFilterOptions {
  return { ...options, assigneeId: undefined, statusScope: 'all' };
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
  return filterTicketsByPeople(workHubBaseTickets(tickets, people, options), people, query);
}

export function workHubBrowsedTickets(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options: WorkFilterOptions,
  query: TicketBrowseQuery,
): Ticket[] {
  return filterTicketsForBrowse(workHubBaseTickets(tickets, people, options), people, query);
}
