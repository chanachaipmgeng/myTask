import type { Ticket } from './models';
import { ticketDueDay } from './work-views';
import { workflowStatusOf } from './workflow';

/** Hours of a ticket are often filled in some days after it closed. */
const CLOSED_DAYS_KEPT = 14;

/** The tickets a person may log hours on for a day: theirs to do or in their hands, linked to myProject. */
export function ticketsToLogTimeOn(tickets: readonly Ticket[], personId: string, date: string): Ticket[] {
  const oldestClosed = new Date(Date.parse(`${date}T00:00:00Z`) - CLOSED_DAYS_KEPT * 86_400_000).toISOString().slice(0, 10);
  const isDone = (t: Ticket) => t.closed || workflowStatusOf(t) === 'Done';
  const rank = (t: Ticket) => (isDone(t) ? 2 : workflowStatusOf(t) === 'In Progress' ? 0 : 1);
  return tickets
    .filter(
      (t) =>
        typeof t.opId === 'number' &&
        [t.assigneeId, t.programmerId, t.currentAssigneeId].includes(personId) &&
        (!isDone(t) || String(t.closedOn ?? '').slice(0, 10) >= oldestClosed),
    )
    .sort(
      (a, b) =>
        rank(a) - rank(b) || (ticketDueDay(a) || '9999').localeCompare(ticketDueDay(b) || '9999') || a.id.localeCompare(b.id),
    );
}

/** % of the tickets closed this year that have hours logged on them; null when none closed. */
export function loggedTimeShare(tickets: readonly Ticket[], today: string): number | null {
  const closed = tickets.filter((t) => t.closed && String(t.closedOn ?? '').slice(0, 4) === today.slice(0, 4));
  if (closed.length === 0) return null;
  return Math.round((closed.filter((t) => t.actualMd > 0).length / closed.length) * 100);
}
