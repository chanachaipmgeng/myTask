import { lateOpeningSentOn } from './late-opening';
import { HolidaySet, countWorkingDays, publicHolidays, weeksLate } from './work-calendar';
import {
  AccessRole,
  BUG_CAUSES,
  BugCause,
  DISCIPLINES,
  Discipline,
  POC_RESULTS,
  PocResult,
  STORY_POINTS,
  StoryPoint,
  Ticket,
  TicketType,
  WORK_CATEGORIES,
  WORKFLOW_STATUSES,
  WorkCategory,
  WorkflowStatus,
} from './models';

const RANK: Record<WorkflowStatus, number> = {
  Backlog: 0,
  Reopened: 1,
  'In Progress': 1,
  'Code Review': 2,
  'Ready for QA': 3,
  'In QA': 4,
  Done: 5,
};

const STORY_BY_SIZE = {
  XS: 1,
  S: 2,
  M: 3,
  L: 5,
  XL: 8,
} as const;

const CATEGORY_BY_TYPE: Record<TicketType, WorkCategory> = {
  Feature: 'Feature',
  CR: 'Feature',
  'Bug-Investigate': 'BugInternal',
  'Bug-Fix': 'BugInternal',
  Spike: 'R&D-PoC',
  Ops: 'Feature',
  TechDebt: 'Refactor',
};

export const CATEGORY_LABELS: Record<WorkCategory, string> = {
  Feature: 'Feature',
  'R&D-PoC': 'R&D / PoC',
  Refactor: 'Refactor',
  BugInternal: 'Bug ภายใน',
  BugProduction: 'Bug production',
};

export const DISCIPLINE_LABELS: Record<Discipline, string> = {
  FE: 'FE',
  BE: 'BE',
  'Full-Stack': 'Full-Stack',
  'AI-Data': 'AI / Data',
  Infra: 'Infra',
};

export interface WorkflowFields {
  discipline: Discipline | string;
  workCategory: WorkCategory | string;
  storyPoints: StoryPoint | null;
  firstDueOn: string | null;
  mrLink: string;
  pocResult: PocResult | string;
  bugCause: BugCause | string;
}

export interface VelocityRow {
  personId: string;
  name: string;
  points: number;
  /** Estimate MD รวมของใบ Done — ใช้แทนเมื่อไม่มีใครกรอก Story Points (ข้อมูล OpenProject จริงไม่มีฟิลด์นี้) */
  md: number;
  /** จำนวนใบ Done ของคนนี้ */
  doneCount: number;
}

export interface CategoryShare {
  key: WorkCategory;
  label: string;
  points: number;
  pct: number;
}

export interface PipelineReport {
  velocity: VelocityRow[];
  /** ใบ Done ทั้งหมดที่มีผู้รับ และจำนวนที่กรอก Story Points — ถ้าเป็น 0 ห้ามแสดง Velocity เป็น pts */
  doneTotal: number;
  donePointed: number;
  onTimePct: number;
  onTimeHit: number;
  onTimeTotal: number;
  firstTimePct: number;
  firstTimeHit: number;
  firstTimeTotal: number;
  categories: CategoryShare[];
}

export type MoveResult = { ok: true; ticket: Ticket } | { ok: false; message: string };

export function isWorkflowStatus(value: string): value is WorkflowStatus {
  return (WORKFLOW_STATUSES as readonly string[]).includes(value);
}

export function isStoryPoint(value: number | null | undefined): value is StoryPoint {
  return value != null && (STORY_POINTS as readonly number[]).includes(value);
}

export function isDiscipline(value: string): value is Discipline {
  return (DISCIPLINES as readonly string[]).includes(value);
}

export function isWorkCategory(value: string): value is WorkCategory {
  return (WORK_CATEGORIES as readonly string[]).includes(value);
}

export function isPocResult(value: string): value is PocResult {
  return (POC_RESULTS as readonly string[]).includes(value);
}

export function isBugCause(value: string): value is BugCause {
  return (BUG_CAUSES as readonly string[]).includes(value);
}

export function isBugCategory(category: string | undefined): boolean {
  return category === 'BugInternal' || category === 'BugProduction';
}

export function workflowStatusOf(ticket: Ticket): WorkflowStatus {
  if (ticket.workflowStatus && isWorkflowStatus(ticket.workflowStatus)) {
    return ticket.workflowStatus;
  }
  if (ticket.assigneeId.trim() === '') {
    return 'Backlog';
  }
  if (ticket.closed) {
    return 'Done';
  }
  if (ticket.reopenCount > 0) {
    return 'Reopened';
  }
  return 'In Progress';
}

/** A ticket whose stage follows its status on myProject: moving it here has to change it there first. */
export function statusFollowsMyProject<T extends Pick<Ticket, 'source' | 'opId'>>(
  ticket: T,
): ticket is T & { opId: number } {
  return ticket.source === 'openproject' && typeof ticket.opId === 'number';
}

/** Said instead of moving such a ticket while writing back to myProject is off. */
export function moveOnMyProjectMessage(ticketId: string): string {
  return `${ticketId} เป็นใบของ myProject และตอนนี้ myTask ยังแก้สถานะบน myProject ไม่ได้ — ให้ย้ายสถานะใน myProject แล้วที่นี่จะเปลี่ยนตามเมื่อซิงก์`;
}

/**
 * Work stopped on purpose: On Hold in myProject, or paused here for urgent MD-direct work.
 * Such a ticket is neither late nor part of anyone's load until it starts again.
 */
export function isOnHold(ticket: Pick<Ticket, 'opStatus' | 'isPaused'>): boolean {
  return ticket.isPaused === true || (ticket.opStatus ?? '').trim().toLowerCase() === 'on hold';
}

/** Built once: creating a formatter costs ~0.1 ms, and this runs for every ticket read from the database. */
const BANGKOK_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayInBangkok(now = new Date()): string {
  return BANGKOK_DAY.format(now);
}

function isoDay(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * Working days (Mon–Fri, not a company holiday) from today (exclusive) up to due (inclusive).
 * Negative when overdue. Null without a due date.
 */
export function workingDaysBetween(
  today: string,
  dueOn: string | null | undefined,
  holidays: HolidaySet = publicHolidays(),
): number | null {
  if (!dueOn) {
    return null;
  }
  const start = Date.parse(`${today}T00:00:00Z`);
  const end = Date.parse(`${dueOn}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return null;
  }
  if (end >= start) {
    return countWorkingDays(isoDay(start + 86_400_000), dueOn, holidays);
  }
  // Overdue: the due day counts, today does not.
  const late = countWorkingDays(dueOn, isoDay(start - 86_400_000), holidays);
  return late === 0 ? 0 : -late;
}

export type RoleCheckResult = { ok: true } | { ok: false; message: string };

/**
 * Checks whether a user with `role` is allowed to transition a card between columns on /work/board.
 * - admin / lead: can move between any valid workflow statuses (including closing to Done).
 * - member: can move cards through active work up to Ready for QA / In QA, but cannot close into Done
 *   or reopen a Done ticket.
 */
export function canMoveWorkflowByRole(
  role: AccessRole | null | undefined,
  from: WorkflowStatus,
  target: WorkflowStatus,
): RoleCheckResult {
  const effective: AccessRole = role ?? 'member';
  if (effective === 'admin' || effective === 'manager' || effective === 'lead') {
    return { ok: true };
  }
  if (effective === 'executive') {
    return { ok: false, message: 'ผู้บริหารมีสิทธิ์ดูข้อมูลเท่านั้น ไม่สามารถย้ายสถานะใบงานได้' };
  }
  if (from === 'Done') {
    return { ok: false, message: 'ใบที่ Done แล้ว เฉพาะหัวหน้าทีม ผู้จัดการ หรือผู้ดูแลระบบเท่านั้นที่ย้ายสถานะได้' };
  }
  if (target === 'Done') {
    return { ok: false, message: 'เฉพาะหัวหน้าทีม ผู้จัดการ หรือผู้ดูแลระบบเท่านั้นที่ตรวจปิดงานเข้า Done ได้' };
  }
  return { ok: true };
}

/** Only admin, manager and lead can edit planning fields (story points, first due date, discipline, work category) on /work/board. */
export function canEditBoardPlanning(role: AccessRole | null | undefined): boolean {
  return role === 'admin' || role === 'manager' || role === 'lead';
}

export function moveWorkflow(ticket: Ticket, target: WorkflowStatus, today: string): MoveResult {
  const from = workflowStatusOf(ticket);
  if (from === target) {
    return { ok: true, ticket: { ...ticket, workflowStatus: from } };
  }
  const missing = missingFields(ticket, target);
  if (missing.length > 0) {
    return { ok: false, message: `ขาด ${missing.join(', ')}` };
  }
  const reopenCount = isBounce(from, target) ? ticket.reopenCount + 1 : ticket.reopenCount;
  const actualStartOn =
    target === 'In Progress' && !ticket.actualStartOn ? today : (ticket.actualStartOn ?? null);
  const enteringReadyForQa = target === 'Ready for QA' && from !== 'Ready for QA';
  const readyForQaAt =
    enteringReadyForQa && !ticket.readyForQaAt ? today : (ticket.readyForQaAt ?? null);
  const devDeliveredOn =
    enteringReadyForQa && !ticket.devDeliveredOn ? today : (ticket.devDeliveredOn ?? null);
  const deliveryAnchor = lateOpeningSentOn(ticket) ?? readyForQaAt ?? devDeliveredOn ?? null;
  const weekOffset =
    deliveryAnchor && ticket.firstDueOn
      ? weeksLate(ticket.firstDueOn, deliveryAnchor)
      : ticket.weekOffset;
  const closing = target === 'Done' && !ticket.closed;
  const reopening = from === 'Done' && target !== 'Done';
  const moved = {
    ticket: {
      ...ticket,
      workflowStatus: target,
      reopenCount,
      actualStartOn,
      readyForQaAt,
      devDeliveredOn,
      weekOffset,
      closed: closing ? true : reopening ? false : ticket.closed,
      closedOn: closing ? today : reopening ? null : ticket.closedOn,
    },
  };
  return { ok: true, ticket: autoResumeOnDelivery(moved.ticket, today) };
}

/** Statuses after In Progress: the paused work has been picked up again and delivered onward. */
const DELIVERED_STATUSES: ReadonlySet<string> = new Set(['Code Review', 'Ready for QA', 'In QA', 'Done']);

/**
 * Lifts an MD-mandate pause once the ticket moves past In Progress or closes, so a forgotten
 * «ปลดพักงาน» never costs the developer the paused-ticket protection. Keeps pausedDays and
 * pausedByTicketId as history.
 */
export function autoResumeOnDelivery(ticket: Ticket, today: string): Ticket {
  if (!ticket.isPaused) return ticket;
  const status = ticket.workflowStatus ?? (ticket.closed ? 'Done' : '');
  if (!ticket.closed && !DELIVERED_STATUSES.has(status)) return ticket;
  return { ...ticket, isPaused: false, pausedReason: null, pausedAt: null, autoResumedOn: today };
}

export function editWorkflow(ticket: Ticket, fields: WorkflowFields): MoveResult {
  if (ticket.firstDueOn && fields.firstDueOn !== ticket.firstDueOn) {
    return { ok: false, message: 'วันส่งครั้งแรกถูกล็อกแล้ว' };
  }
  if (fields.storyPoints !== null && !isStoryPoint(fields.storyPoints)) {
    return { ok: false, message: 'Story Points ต้องเป็น 1, 2, 3, 5, 8 หรือ 13' };
  }
  if (fields.discipline && !isDiscipline(fields.discipline)) {
    return { ok: false, message: 'ด้านเทคนิคไม่ถูกต้อง' };
  }
  if (fields.workCategory && !isWorkCategory(fields.workCategory)) {
    return { ok: false, message: 'หมวดงานไม่ถูกต้อง' };
  }
  const pocResult = fields.workCategory === 'R&D-PoC' && isPocResult(fields.pocResult) ? fields.pocResult : '';
  const bugCause = isBugCategory(fields.workCategory) && isBugCause(fields.bugCause) ? fields.bugCause : '';
  return {
    ok: true,
    ticket: {
      ...ticket,
      discipline: fields.discipline,
      workCategory: fields.workCategory,
      storyPoints: fields.storyPoints,
      firstDueOn: ticket.firstDueOn || fields.firstDueOn,
      mrLink: fields.mrLink.trim(),
      pocResult,
      bugCause,
    },
  };
}

export function pipelineReport(
  tickets: readonly Ticket[],
  people: readonly { id: string; nickname: string }[],
): PipelineReport {
  const names = new Map(people.map((person) => [person.id, person.nickname]));
  const velocity = new Map<string, { points: number; md: number; doneCount: number }>();
  let doneTotal = 0;
  let donePointed = 0;
  let onTimeHit = 0;
  let onTimeTotal = 0;
  let firstTimeHit = 0;
  const categoryPoints = new Map<WorkCategory, number>();
  for (const key of WORK_CATEGORIES) {
    categoryPoints.set(key, 0);
  }
  for (const ticket of tickets) {
    // Same rule as the score: closed tickets, on time when they reached QA by the first due date.
    if (ticket.closed) {
      onTimeTotal += 1;
      if (ticket.reopenCount <= 0) {
        firstTimeHit += 1;
      }
      if ((ticket.weekOffset ?? 0) <= 0) {
        onTimeHit += 1;
      }
    }
    const points = ticket.storyPoints ?? 0;
    const category = ticket.workCategory ?? '';
    if (isWorkCategory(category)) {
      categoryPoints.set(category, (categoryPoints.get(category) ?? 0) + points);
    }
    if (workflowStatusOf(ticket) === 'Done' && ticket.assigneeId.trim() !== '') {
      const row = velocity.get(ticket.assigneeId) ?? { points: 0, md: 0, doneCount: 0 };
      row.points += points;
      row.md += ticket.estimateMd > 0 ? ticket.estimateMd : 0;
      row.doneCount += 1;
      velocity.set(ticket.assigneeId, row);
      doneTotal += 1;
      if (ticket.storyPoints) {
        donePointed += 1;
      }
    }
  }
  const categoryTotal = [...categoryPoints.values()].reduce((sum, points) => sum + points, 0);
  return {
    velocity: [...velocity.entries()]
      .map(([personId, row]) => ({
        personId,
        name: names.get(personId) ?? personId,
        points: row.points,
        md: Math.round(row.md * 100) / 100,
        doneCount: row.doneCount,
      }))
      .sort(
        (left, right) =>
          right.points - left.points || right.md - left.md || left.name.localeCompare(right.name, 'th'),
      ),
    doneTotal,
    donePointed,
    onTimePct: percent(onTimeHit, onTimeTotal),
    onTimeHit,
    onTimeTotal,
    firstTimePct: percent(firstTimeHit, onTimeTotal),
    firstTimeHit,
    firstTimeTotal: onTimeTotal,
    categories: WORK_CATEGORIES.map((key) => {
      const points = categoryPoints.get(key) ?? 0;
      return { key, label: CATEGORY_LABELS[key], points, pct: percent(points, categoryTotal) };
    }),
  };
}

/** Fills pipeline fields on seed tickets without touching score inputs. */
export function decorateSeed(ticket: Ticket, seed: Partial<Ticket>): Ticket {
  const status = seed.workflowStatus ?? derivedStatus(ticket);
  const hasAssignee = ticket.assigneeId.trim() !== '';
  const storyPoints =
    seed.storyPoints !== undefined ? seed.storyPoints : hasAssignee ? STORY_BY_SIZE[ticket.size] : null;
  const firstDueOn =
    seed.firstDueOn !== undefined ? seed.firstDueOn : hasAssignee ? (ticket.closedOn ?? '2025-10-31') : null;
  const workCategory =
    seed.workCategory !== undefined ? seed.workCategory : hasAssignee ? CATEGORY_BY_TYPE[ticket.type] : '';
  const discipline =
    seed.discipline !== undefined ? seed.discipline : hasAssignee ? (ticket.track === 'RD' ? 'BE' : 'Full-Stack') : '';
  const mrLink =
    seed.mrLink !== undefined
      ? seed.mrLink
      : RANK[status] >= RANK['Code Review']
        ? `https://git.local/mr/${ticket.id}`
        : '';
  const actualStartOn =
    seed.actualStartOn !== undefined ? seed.actualStartOn : RANK[status] >= RANK['In Progress'] ? '2025-10-06' : null;
  let devDeliveredOn = seed.devDeliveredOn !== undefined ? seed.devDeliveredOn : null;
  if (seed.devDeliveredOn === undefined && RANK[status] >= RANK['Ready for QA'] && firstDueOn) {
    devDeliveredOn = ticket.weekOffset > 0 ? addDays(firstDueOn, 14) : firstDueOn;
  }
  const bugCause =
    seed.bugCause !== undefined ? seed.bugCause : isBugCategory(workCategory) && status === 'Done' ? 'Logic' : '';
  const pocResult =
    seed.pocResult !== undefined ? seed.pocResult : workCategory === 'R&D-PoC' && status === 'Done' ? 'Adopted' : '';
  return {
    ...ticket,
    workflowStatus: status,
    storyPoints,
    firstDueOn,
    workCategory,
    discipline,
    mrLink,
    actualStartOn,
    devDeliveredOn,
    bugCause,
    pocResult,
  };
}

function derivedStatus(ticket: Ticket): WorkflowStatus {
  if (ticket.assigneeId.trim() === '') {
    return 'Backlog';
  }
  if (ticket.closed) {
    return 'Done';
  }
  if (ticket.reopenCount > 0) {
    return 'Reopened';
  }
  return 'In Progress';
}

function missingFields(ticket: Ticket, target: WorkflowStatus): string[] {
  const missing: string[] = [];
  if (RANK[target] >= RANK['In Progress']) {
    if (ticket.assigneeId.trim() === '') {
      missing.push('ผู้รับผิดชอบ');
    }
    if (!ticket.firstDueOn) {
      missing.push('วันส่ง');
    }
  }
  if (RANK[target] >= RANK['Code Review'] && !(ticket.mrLink ?? '').trim()) {
    missing.push('ลิงก์ MR');
  }
  if (target === 'Done' && isBugCategory(ticket.workCategory) && !(ticket.bugCause ?? '')) {
    missing.push('สาเหตุของ Bug');
  }
  return missing;
}

function isBounce(from: WorkflowStatus, target: WorkflowStatus): boolean {
  return (from === 'Code Review' || from === 'In QA') && RANK[target] < RANK[from];
}

function percent(hit: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((hit / total) * 100);
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
