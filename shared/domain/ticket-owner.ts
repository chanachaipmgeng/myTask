import type { Ticket } from './models';

/**
 * Who does a ticket and who holds it are two people in the development teams. The Programmer field
 * names who does the work and gets the score; the Assignee moves on with the ticket: the head who
 * hands it out, the lead who reviews it, then whoever tests it. `assigneeId` is the Programmer when
 * there is one and the current Assignee otherwise, `currentAssigneeId` is always the Assignee.
 */

type OwnerFields = Pick<
  Ticket,
  'source' | 'opType' | 'opStatus' | 'closed' | 'assigneeId' | 'programmerId' | 'currentAssigneeId'
>;

/** Tickets closed without anybody doing the work. */
export function isRejectedStatus(name: string | null | undefined): boolean {
  return /rejected|not applicable|cancelled|ปฏิเสธ/i.test(name ?? '');
}

/** Development types of myProject, the only ones that have the Programmer field. */
export function takesProgrammer(ticket: Pick<Ticket, 'source' | 'opType'>): boolean {
  return ticket.source === 'openproject' && /^(DEV|RD)-/i.test((ticket.opType ?? '').trim());
}

/** Nobody is named as doing the work, so the score follows whoever holds the ticket. */
export function missesProgrammer(ticket: OwnerFields): boolean {
  return takesProgrammer(ticket) && !ticket.programmerId?.trim() && !isRejectedStatus(ticket.opStatus);
}

/** Somebody holds the ticket but has not picked who does it yet. */
export function waitsForProgrammer(ticket: OwnerFields): boolean {
  return !ticket.closed && !!ticket.assigneeId?.trim() && missesProgrammer(ticket);
}

/** The ticket handed to the person who will do it. */
export function assignedTo<T extends Ticket>(ticket: T, personId: string): T {
  return {
    ...ticket,
    assigneeId: personId,
    currentAssigneeId: personId,
    ...(takesProgrammer(ticket) ? { programmerId: personId } : {}),
  };
}

export function unassigned<T extends Ticket>(ticket: T): T {
  return { ...ticket, assigneeId: '', currentAssigneeId: undefined, programmerId: undefined };
}

/** One ticket on «ถือไว้ตรวจ»: no score or time, since the holder may be from another department. */
export interface HeldTicketRow {
  id: string;
  title: string;
  /** Status name in myProject. */
  status: string;
  stage: string;
  ownerId: string;
  ownerName: string;
  dueOn: string | null;
  /** The ticket in myProject. */
  opUrl: string | null;
  /** False when the ticket belongs to a team this person may not open in myTask. */
  canOpen: boolean;
}

export interface HeldTicketsResponse {
  total: number;
  rows: HeldTicketRow[];
}

/** Who holds a ticket now and who it can be given to: the members of its project in myProject. */
export interface TicketAssigneeResponse {
  ok: boolean;
  message?: string;
  writeback: boolean;
  title: string;
  /** Status name in myProject. */
  status: string;
  /** myProject account of the holder; null when nobody holds it. */
  currentId: number | null;
  /** Nobody is named as Programmer, so the score goes to whoever gets the ticket. */
  scoreFollows: boolean;
  people: { id: number; name: string }[];
}

export interface TicketAssigneeSaveResponse {
  ok: boolean;
  message?: string;
  writebackDisabled?: boolean;
  assigneeName?: string;
}
