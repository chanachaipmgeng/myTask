import { normalizeTrack, type Ticket } from './models';
import { weeksLate } from './work-calendar';

/**
 * R&D sometimes does the work first and opens the ticket afterwards, because nobody opened one for them.
 * The status then only changes after the opening day, so the work looks later than it was. Kept on a
 * ticket whose typed Receipt or Reply Date is from before the day it was opened.
 */
export interface LateOpening {
  /** Day the ticket was opened in myProject (YYYY-MM-DD, Bangkok). */
  openedOn: string;
  /** Who opened it; empty when that is nobody in myTask. */
  openedById: string;
  /** R&D opened it themselves in an internal project, so the typed Reply Date counts without asking. */
  trusted: boolean;
  /** The typed Reply Date when it is from before the opening day: when the work was really sent. */
  sentOn: string | null;
  /** The work would have been sent before it was received, so one of the typed dates is wrong. */
  conflicting?: true;
  /** What a lead decided about `sentOn`; goes before `trusted`. */
  decision?: LateOpeningDecision;
  decidedById?: string;
}

export type LateOpeningDecision = 'accepted' | 'rejected';

/** counted = on-time is measured from `sentOn` · waiting = a lead has to confirm it · noted = nothing to measure from. */
export type LateOpeningState = 'counted' | 'waiting' | 'rejected' | 'noted';

export function lateOpeningFrom(input: {
  track: string;
  openedOn: string | null;
  openedById: string;
  trusted: boolean;
  /** Dates people typed, not ones myTask filled in. */
  receiptDate: string | null;
  replyDate: string | null;
  previous?: LateOpening | null;
}): LateOpening | undefined {
  const { openedOn, receiptDate, replyDate, previous } = input;
  if (!openedOn || normalizeTrack(input.track) !== 'RND') return undefined;
  const sentOn = replyDate && replyDate < openedOn ? replyDate : null;
  if (!sentOn && !(receiptDate && receiptDate < openedOn)) return undefined;
  const decided = sentOn && previous?.decision && previous.sentOn === sentOn;
  return {
    openedOn,
    openedById: input.openedById,
    trusted: input.trusted,
    sentOn,
    ...(sentOn && receiptDate && sentOn < receiptDate ? { conflicting: true as const } : {}),
    ...(decided ? { decision: previous.decision, decidedById: previous.decidedById } : {}),
  };
}

export function lateOpeningState(ticket: Pick<Ticket, 'lateOpening'>): LateOpeningState | null {
  const late = ticket.lateOpening;
  if (!late) return null;
  if (!late.sentOn) return 'noted';
  if (late.decision) return late.decision === 'accepted' ? 'counted' : 'rejected';
  return late.trusted && !late.conflicting ? 'counted' : 'waiting';
}

/** The day the work was really sent, when the ticket was only opened afterwards and that day counts. */
export function lateOpeningSentOn(ticket: Pick<Ticket, 'lateOpening'>): string | null {
  return lateOpeningState(ticket) === 'counted' ? ticket.lateOpening!.sentOn : null;
}

type SentFields = Pick<Ticket, 'lateOpening' | 'readyForQaAt' | 'devDeliveredOn' | 'replyDate' | 'closedOn'>;

/** The day on-time is measured from: when development handed the work over, not when QA was done with it. */
export function workSentOn(ticket: SentFields): string | null {
  return (
    lateOpeningSentOn(ticket) ||
    ticket.readyForQaAt ||
    ticket.devDeliveredOn ||
    ticket.replyDate ||
    ticket.closedOn ||
    null
  );
}

/** Lateness follows the day the work was sent, unless it was given some other way, such as a myProject field. */
export function withLateOpening(ticket: Ticket, lateOpening: LateOpening | undefined): Ticket {
  const next: Ticket = { ...ticket, lateOpening };
  if (!lateOpening) delete next.lateOpening;
  if (ticket.weekOffset === weeksLate(ticket.firstDueOn, workSentOn(ticket))) {
    next.weekOffset = weeksLate(next.firstDueOn, workSentOn(next));
  }
  return next;
}

export function withLateOpeningDecision(ticket: Ticket, decision: LateOpeningDecision, decidedById: string): Ticket {
  return ticket.lateOpening?.sentOn
    ? withLateOpening(ticket, { ...ticket.lateOpening, decision, decidedById })
    : ticket;
}

/** Label for lists; empty for a ticket opened before the work, as most are. */
export function lateOpeningLabel(ticket: Pick<Ticket, 'lateOpening'>): string {
  const state = lateOpeningState(ticket);
  if (!state) return '';
  return state === 'waiting' ? 'เปิดย้อนหลัง · รอยืนยัน' : 'เปิดย้อนหลัง';
}
