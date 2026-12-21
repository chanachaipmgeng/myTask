import { EmployeeLeave, Person, Ticket, normalizeTrack, trackDisplayLabel } from './models';
import { WEEKLY_QUOTA, calculateNetWeeklyQuota, formatMd, roundMd } from './scoring';
import { weekDeductions } from './leaves';
import { todayInBangkok } from './workflow';
import type { Size } from './models';

/** MD to reserve for an open ticket that has no estimate yet, by confirmed size. */
export const SIZE_LOAD_MD: Record<Size, number> = { XS: 0.25, S: 0.5, M: 1, L: 2, XL: 3 };
/** MD to reserve when a ticket has neither an estimate nor a confirmed size. */
export const UNKNOWN_LOAD_MD = 1;

/**
 * Load an open ticket puts on someone's week. Uses the estimate when there is one; otherwise the
 * confirmed size (myProject field or lead), otherwise 1 MD — so tickets without estimates no
 * longer make a person look free.
 */
export function ticketLoadMd(ticket: Pick<Ticket, 'estimateMd' | 'size' | 'sizeSource'>): number {
  if (ticket.estimateMd > 0) return ticket.estimateMd;
  if ((ticket.sizeSource === 'cf' || ticket.sizeSource === 'lead') && ticket.size in SIZE_LOAD_MD) {
    return SIZE_LOAD_MD[ticket.size];
  }
  return UNKNOWN_LOAD_MD;
}

/** Total load of open tickets, and how many of them were counted without an estimate. */
export function openLoad(open: readonly Pick<Ticket, 'estimateMd' | 'size' | 'sizeSource'>[]): { md: number; guessed: number } {
  let md = 0;
  let guessed = 0;
  for (const ticket of open) {
    md += ticketLoadMd(ticket);
    if (!(ticket.estimateMd > 0)) guessed += 1;
  }
  return { md: roundMd(md), guessed };
}

export const UNPLANNED_RESERVE_MD = 1;
export const WIP_MAX = 2;
export const XL_MAX = 1;

export interface CapacityRow {
  id: string;
  personLabel: string;
  nickname: string;
  level: Person['level'];
  track: Person['track'];
  trackLabel: string;
  quota: number;
  openMd: number;
  /** Open tickets without an estimate, counted by size (or 1 MD) in openMd. */
  guessedCount: number;
  openCount: number;
  xlCount: number;
  freeMd: number;
  wipLabel: string;
  xlLabel: string;
  status: string;
  available: boolean;
}

export interface QueuePlan {
  ticket: Ticket;
  fits: boolean;
  personId: string | null;
  personLabel: string;
  text: string;
}

interface LoadState {
  row: CapacityRow;
  freeMd: number;
  openCount: number;
  xlCount: number;
}

export function planNewWork(
  people: readonly Person[],
  tickets: readonly Ticket[],
  quotas: Record<Person['level'], number> = WEEKLY_QUOTA,
  leaves: readonly EmployeeLeave[] = [],
  /** Any day of the week to plan; the quota counts leave and holidays of that week only. */
  today: string = todayInBangkok(),
): { rows: CapacityRow[]; plans: QueuePlan[] } {
  const openByAssignee = new Map<string, Ticket[]>();
  const queue: Ticket[] = [];
  for (const ticket of tickets) {
    if (ticket.closed) continue;
    const aid = ticket.assigneeId.trim();
    if (!aid) {
      queue.push(ticket);
    } else {
      const list = openByAssignee.get(aid);
      if (list) list.push(ticket);
      else openByAssignee.set(aid, [ticket]);
    }
  }
  const leavesByUser = new Map<string, EmployeeLeave[]>();
  for (const leave of leaves) {
    const list = leavesByUser.get(leave.userId);
    if (list) list.push(leave);
    else leavesByUser.set(leave.userId, [leave]);
  }
  const rows = people.map((person) =>
    capacityRow(person, openByAssignee.get(person.id) ?? [], quotas, leavesByUser.get(person.id) ?? [], today),
  );
  const state = new Map<string, LoadState>(
    rows.map((row) => [row.id, { row, freeMd: row.freeMd, openCount: row.openCount, xlCount: row.xlCount }]),
  );
  queue.sort((left, right) => right.estimateMd - left.estimateMd || left.id.localeCompare(right.id));

  const plans = queue.map((ticket) => propose(ticket, state));
  return { rows, plans };
}

function capacityRow(
  person: Person,
  open: readonly Ticket[],
  quotas: Record<Person['level'], number>,
  personLeaves: readonly EmployeeLeave[] = [],
  today: string = todayInBangkok(),
): CapacityRow {
  const { md: openMd, guessed: guessedCount } = openLoad(open);
  // Only this week's leave and holidays; a leave on a holiday or weekend does not count twice.
  const { leaveDays, holidayDays } = weekDeductions(personLeaves, today);
  const quota = calculateNetWeeklyQuota(quotas[person.level], leaveDays, holidayDays);
  const freeMd = roundMd(quota - openMd - UNPLANNED_RESERVE_MD);
  const openCount = open.length;
  const xlCount = open.filter((ticket) => ticket.size === 'XL').length;
  const available = freeMd > 0 && openCount < WIP_MAX;
  return {
    id: person.id,
    personLabel: `${person.nickname} · ${person.role}`,
    nickname: person.nickname,
    level: person.level,
    track: person.track,
    trackLabel: trackDisplayLabel(person.track),
    quota,
    openMd,
    guessedCount,
    openCount,
    xlCount,
    freeMd,
    wipLabel: `${openCount}/${WIP_MAX}`,
    xlLabel: `${xlCount}/${XL_MAX}`,
    status: available ? 'ว่าง' : 'ไม่ว่าง',
    available,
  };
}

function propose(ticket: Ticket, state: Map<string, LoadState>): QueuePlan {
  const targetTrack = normalizeTrack(ticket.track);
  const trackLabel = trackDisplayLabel(ticket.track);
  const candidates = [...state.values()]
    .filter((load) => normalizeTrack(load.row.track) === targetTrack)
    .filter((load) => load.openCount < WIP_MAX)
    .filter((load) => ticket.size !== 'XL' || load.xlCount < XL_MAX)
    .filter((load) => load.freeMd + 1e-9 >= ticket.estimateMd)
    .sort(
      (left, right) =>
        right.freeMd - left.freeMd || left.row.nickname.localeCompare(right.row.nickname, 'th'),
    );
  const chosen = candidates[0];
  if (!chosen) {
    return {
      ticket,
      fits: false,
      personId: null,
      personLabel: '',
      text: `${ticket.id} ${formatMd(ticket.estimateMd)} MD ใส่สัปดาห์นี้ไม่ได้ เพราะโควตาที่เหลือ WIP หรือ XL ไม่พอในสาย ${trackLabel}`,
    };
  }
  chosen.freeMd = roundMd(chosen.freeMd - ticket.estimateMd);
  chosen.openCount += 1;
  if (ticket.size === 'XL') {
    chosen.xlCount += 1;
  }
  return {
    ticket,
    fits: true,
    personId: chosen.row.id,
    personLabel: chosen.row.personLabel,
    text: `${ticket.id} ${formatMd(ticket.estimateMd)} MD ใส่สัปดาห์นี้ได้ที่ ${chosen.row.personLabel} หลังกัน 1 MD นอกแผน จะเหลือ ${formatMd(chosen.freeMd)} MD`,
  };
}
