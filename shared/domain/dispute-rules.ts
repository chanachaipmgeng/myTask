import { Ticket, TicketDispute } from './models';
import { scoreTicket } from './scoring';

/** Rules for score-review requests, shared by the API and the page. */

export const DISPUTE_SELF_REVIEW_MESSAGE = 'พิจารณาคำขอของตัวเองไม่ได้ ต้องให้หัวหน้าทีมหรือผู้ดูแลระบบคนอื่นพิจารณา';
export const DISPUTE_NO_SCORE_MESSAGE = 'ใบนี้ยังไม่มีคะแนน ยื่นขอทบทวนได้หลังปิดใบแล้ว';

/** Nobody reviews their own request, admins included. */
export function canReviewDispute(dispute: Pick<TicketDispute, 'requesterId'>, reviewerId: string): boolean {
  return dispute.requesterId !== reviewerId;
}

/** Only a closed ticket with a score has something to review. */
export function isDisputable(ticket: Ticket): boolean {
  return ticket.closed && scoreTicket(ticket).total !== null;
}

/** Tickets to choose from: the viewer's own first, then the latest closed. */
export function disputeCandidates(tickets: readonly Ticket[], viewerId: string): Ticket[] {
  const own = (ticket: Ticket) => (ticket.assigneeId === viewerId ? 0 : 1);
  return tickets
    .filter(isDisputable)
    .sort(
      (a, b) =>
        own(a) - own(b) || (b.closedOn ?? '').localeCompare(a.closedOn ?? '') || a.id.localeCompare(b.id),
    );
}
