import { EmployeeLeave, Person, Ticket, WorkflowStatus } from './models';
import { evaluatePolicySla } from './policy-sla';
import { WEEKLY_QUOTA, roundMd } from './scoring';
import { mondayOfWeek, overdueAgeOf, resolveProjectKey, shiftIsoDay, STALE_OVERDUE_DAYS } from './work-views';
import { isOnHold, todayInBangkok, workflowStatusOf } from './workflow';
import { isWorkingDay } from './work-calendar';
import { leaveDayFraction } from './leaves';

/**
 * Glance model for /cockpit.
 * Groups real tickets into Done / กำลังทำ / รอ and a man-day pulse.
 * Scoring formulas stay in scoring.ts — this file only counts and sums.
 */

export type WorkStance = 'done' | 'moving' | 'waiting';
export type TaskSliceId = 'waiting' | 'progress' | 'review' | 'done';
export type OverviewPulseRange = '7d' | '8w' | '6m';

const MOVING_STATUSES: readonly WorkflowStatus[] = [
  'In Progress',
  'Code Review',
  'Ready for QA',
  'In QA',
];
const REVIEW_STATUSES: readonly WorkflowStatus[] = ['Code Review', 'Ready for QA', 'In QA'];
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const DOW = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

export interface StanceCounts {
  done: number;
  moving: number;
  waiting: number;
  total: number;
}

export interface StanceSegment {
  key: WorkStance;
  count: number;
  pct: number;
}

export interface OverviewStanceRow {
  id: 'tickets' | 'projects' | 'reviews' | 'sla';
  label: string;
  detail: string;
  counts: StanceCounts;
  route: string;
}

export interface OverviewTaskSlice {
  id: TaskSliceId;
  label: string;
  count: number;
}

export interface OverviewTaskStatus {
  total: number;
  done: number;
  donePct: number;
  slices: OverviewTaskSlice[];
}

export interface OverviewPulseBar {
  key: string;
  label: string;
  effortMd: number;
  capacityMd: number;
  partial: boolean;
}

export interface OverviewPulse {
  range: OverviewPulseRange;
  effortMd: number;
  capacityMd: number;
  bookedPct: number;
  bars: OverviewPulseBar[];
  outsideEffortMd: number;
  note: string;
}

export interface OverviewGlance {
  rows: OverviewStanceRow[];
  taskStatus: OverviewTaskStatus;
  pulse: OverviewPulse;
}

export interface OverviewGlanceInput {
  tickets: readonly Ticket[];
  people: readonly Person[];
  leaves?: readonly EmployeeLeave[];
  range?: OverviewPulseRange;
  today?: string;
  /** lead/admin เปิดงานค้าง & SLA ได้ — member ไปรายการงาน */
  canOpenHandoff?: boolean;
}

/** ใบที่ปิดแล้วถือว่าเสร็จ แม้สถานะบนการ์ดจะค้างขั้นเก่า */
export function ticketWorkStance(ticket: Ticket): WorkStance {
  if (ticket.closed || workflowStatusOf(ticket) === 'Done') {
    return 'done';
  }
  const status = workflowStatusOf(ticket);
  if (ticket.blocker || status === 'Backlog' || status === 'Reopened') {
    return 'waiting';
  }
  if (MOVING_STATUSES.includes(status)) {
    return 'moving';
  }
  return 'waiting';
}

/** แยกกำลังทำออกจากกำลังตรวจ — รวมกันเท่ากับแถบ "กำลังทำ" ของใบงาน */
export function ticketTaskSlice(ticket: Ticket): TaskSliceId {
  if (ticket.closed || workflowStatusOf(ticket) === 'Done') {
    return 'done';
  }
  const status = workflowStatusOf(ticket);
  if (ticket.blocker || status === 'Backlog' || status === 'Reopened') {
    return 'waiting';
  }
  if (status === 'In Progress') {
    return 'progress';
  }
  if (REVIEW_STATUSES.includes(status)) {
    return 'review';
  }
  return 'waiting';
}

export function stanceSegments(counts: StanceCounts): StanceSegment[] {
  if (counts.total <= 0) {
    return [];
  }
  return (
    [
      { key: 'done' as const, count: counts.done },
      { key: 'moving' as const, count: counts.moving },
      { key: 'waiting' as const, count: counts.waiting },
    ] as const
  )
    .filter((segment) => segment.count > 0)
    .map((segment) => ({
      ...segment,
      pct: (segment.count / counts.total) * 100,
    }));
}

export function buildOverviewGlance(input: OverviewGlanceInput): OverviewGlance {
  const tickets = input.tickets ?? [];
  const people = input.people ?? [];
  const leaves = input.leaves ?? [];
  const today = (input.today ?? todayInBangkok()).slice(0, 10);
  const range = input.range ?? '7d';
  const handoffRoute = input.canOpenHandoff ? '/work/handoff' : '/work/list';

  const ticketCounts = countStances(tickets.map(ticketWorkStance));
  const projectCounts = countProjectStances(tickets);
  const reviewCounts = countReviewQueue(tickets);
  const slaCounts = countStances(
    tickets.map((ticket) => slaStance(ticket, today)).filter((s): s is WorkStance => s !== null),
  );

  const rows: OverviewStanceRow[] = [
    {
      id: 'tickets',
      label: 'ใบงาน',
      detail: 'เสร็จ · กำลังดำเนินการ (ทำ + ตรวจ) · รอ',
      counts: ticketCounts,
      route: '/work/list',
    },
    {
      id: 'projects',
      label: 'โปรเจกต์',
      detail: 'จัดตามใบงานในโปรเจกต์',
      counts: projectCounts,
      route: '/work/summary',
    },
  ];
  if (reviewCounts.total > 0) {
    rows.push({
      id: 'reviews',
      label: 'ตรวจรีวิว',
      detail: 'คิว MR และตรวจคุณภาพ QA',
      counts: reviewCounts,
      route: '/work/board',
    });
  }
  rows.push({
    id: 'sla',
    label: 'งานค้าง & SLA',
    detail: `ใบที่ยังเปิด: ไม่เลยกำหนด · ค้างเกิน ${STALE_OVERDUE_DAYS} วัน · เลยกำหนด`,
    counts: slaCounts,
    route: handoffRoute,
  });

  return {
    rows,
    taskStatus: buildTaskStatus(tickets),
    pulse: buildTeamPulse(tickets, people, leaves, range, today),
  };
}

function buildTaskStatus(tickets: readonly Ticket[]): OverviewTaskStatus {
  const slices: OverviewTaskSlice[] = [
    { id: 'waiting', label: 'รอ', count: 0 },
    { id: 'progress', label: 'กำลังทำ', count: 0 },
    { id: 'review', label: 'กำลังตรวจ', count: 0 },
    { id: 'done', label: 'เสร็จ', count: 0 },
  ];
  for (const ticket of tickets) {
    const slice = slices.find((item) => item.id === ticketTaskSlice(ticket));
    if (slice) {
      slice.count += 1;
    }
  }
  const total = tickets.length;
  const done = slices.find((item) => item.id === 'done')?.count ?? 0;
  return {
    total,
    done,
    donePct: total > 0 ? Math.round((done / total) * 100) : 0,
    slices,
  };
}

/**
 * คิวที่ยังไม่ปิดเท่านั้น — ไม่นับใบที่ปิดแล้วเป็น "รีวิวเสร็จ"
 * เพราะชุดนั้นซ้ำกับแถวใบงาน
 * รอ = Ready for QA หรือติดบล็อกระหว่างตรวจ · กำลังทำ = Code Review / In QA
 */
function countReviewQueue(tickets: readonly Ticket[]): StanceCounts {
  let moving = 0;
  let waiting = 0;
  for (const ticket of tickets) {
    if (ticket.closed) {
      continue;
    }
    const status = workflowStatusOf(ticket);
    if (!REVIEW_STATUSES.includes(status)) {
      continue;
    }
    if (ticket.blocker || status === 'Ready for QA') {
      waiting += 1;
    } else {
      moving += 1;
    }
  }
  return packCounts(0, moving, waiting);
}

function reviewStance(ticket: Ticket): WorkStance | null {
  if (ticket.closed) return null;
  const status = workflowStatusOf(ticket);
  if (!REVIEW_STATUSES.includes(status)) return null;
  return ticket.blocker || status === 'Ready for QA' ? 'waiting' : 'moving';
}

/**
 * The tickets one stance row counts (all of them, or one segment) — what the row's figure and
 * bar open. For «โปรเจกต์» it is every ticket of the projects in that segment.
 */
export function stanceRowTickets(
  rowId: OverviewStanceRow['id'],
  tickets: readonly Ticket[],
  stance: WorkStance | null = null,
  today: string = todayInBangkok(),
): Ticket[] {
  const day = today.slice(0, 10);
  const match = (s: WorkStance | null) => s !== null && (stance === null || s === stance);
  switch (rowId) {
    case 'tickets':
      return tickets.filter((t) => match(ticketWorkStance(t)));
    case 'reviews':
      return tickets.filter((t) => match(reviewStance(t)));
    case 'sla':
      return tickets.filter((t) => match(slaStance(t, day)));
    case 'projects': {
      const groups = new Map<string, Ticket[]>();
      for (const ticket of tickets) {
        const key = resolveProjectKey(ticket) || '—';
        groups.set(key, [...(groups.get(key) ?? []), ticket]);
      }
      return [...groups.values()].filter((group) => match(projectStance(group))).flat();
    }
  }
}

function countProjectStances(tickets: readonly Ticket[]): StanceCounts {
  const groups = new Map<string, Ticket[]>();
  for (const ticket of tickets) {
    const key = resolveProjectKey(ticket) || '—';
    const list = groups.get(key);
    if (list) {
      list.push(ticket);
    } else {
      groups.set(key, [ticket]);
    }
  }
  let done = 0;
  let moving = 0;
  let waiting = 0;
  for (const group of groups.values()) {
    const stance = projectStance(group);
    if (stance === 'done') done += 1;
    else if (stance === 'moving') moving += 1;
    else waiting += 1;
  }
  return packCounts(done, moving, waiting);
}

function projectStance(tickets: readonly Ticket[]): WorkStance {
  let moving = false;
  let waiting = false;
  for (const ticket of tickets) {
    const stance = ticketWorkStance(ticket);
    if (stance === 'moving') moving = true;
    else if (stance === 'waiting') waiting = true;
  }
  if (moving) return 'moving';
  if (waiting) return 'waiting';
  return 'done';
}

/**
 * Where an open ticket stands against its dates, by the app's one overdue rule (`overdueAgeOf`):
 * `done` = not late (or on hold), `moving` = more than {@link STALE_OVERDUE_DAYS} days late (to close
 * or re-date), `waiting` = late, or past its Policy SLA. Closed tickets are not counted here: how
 * they were delivered is the on-time KPI.
 */
function slaStance(ticket: Ticket, today: string): WorkStance | null {
  if (ticket.closed || workflowStatusOf(ticket) === 'Done') return null;
  if (isOnHold(ticket)) return 'done';
  const age = overdueAgeOf(ticket, today);
  if (age === 'stale') return 'moving';
  if (age === 'recent') return 'waiting';
  const policy = evaluatePolicySla(ticket, today);
  return policy.state === 'breached' || policy.state === 'replied-late' ? 'waiting' : 'done';
}

function countStances(stances: readonly WorkStance[]): StanceCounts {
  let done = 0;
  let moving = 0;
  let waiting = 0;
  for (const stance of stances) {
    if (stance === 'done') done += 1;
    else if (stance === 'moving') moving += 1;
    else waiting += 1;
  }
  return packCounts(done, moving, waiting);
}

function packCounts(done: number, moving: number, waiting: number): StanceCounts {
  return { done, moving, waiting, total: done + moving + waiting };
}

/**
 * ภาระงานเป็น man-day จริง: actual MD ของใบที่ปิดในแต่ละวัน
 * เทียบโควตาสุทธิรายวันทำการ (โควตาสัปดาห์ ÷ 5 หักวันลา · วันหยุดบริษัทนับ 0)
 * ไม่สร้างอนุกรมชั่วโมง
 */
export function buildTeamPulse(
  tickets: readonly Ticket[],
  people: readonly Person[],
  leaves: readonly EmployeeLeave[],
  range: OverviewPulseRange,
  today: string,
): OverviewPulse {
  const effortByDay = new Map<string, number>();
  for (const ticket of tickets) {
    if (!ticket.closed) continue;
    const day = String(ticket.closedOn ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    effortByDay.set(day, (effortByDay.get(day) ?? 0) + (Number(ticket.actualMd) || 0));
  }
  const leaveByKey = new Map<string, number>();
  const peopleIds = new Set(people.map((person) => person.id));
  for (const leave of leaves) {
    if (!peopleIds.has(leave.userId)) continue;
    const day = String(leave.leaveDate ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const key = `${leave.userId}|${day}`;
    leaveByKey.set(key, (leaveByKey.get(key) ?? 0) + leaveDayFraction(leave.deductMd));
  }

  const dayCapacity = (iso: string): number => {
    if (!isWorkingDay(iso)) return 0;
    let sum = 0;
    for (const person of people) {
      const base = WEEKLY_QUOTA[person.level] ?? 0;
      const daily = base / 5;
      const deduct = Math.min(1, leaveByKey.get(`${person.id}|${iso}`) ?? 0);
      sum += Math.max(0, daily * (1 - deduct));
    }
    return sum;
  };

  const buckets = pulseBuckets(range, today);
  const bars: OverviewPulseBar[] = buckets.map((bucket) => {
    let effort = 0;
    let capacity = 0;
    for (const day of eachDay(bucket.from, bucket.to)) {
      effort += effortByDay.get(day) ?? 0;
      capacity += dayCapacity(day);
    }
    return {
      key: bucket.key,
      label: bucket.label,
      effortMd: roundMd(effort),
      capacityMd: roundMd(capacity),
      partial: bucket.partial,
    };
  });

  const effortMd = roundMd(bars.reduce((sum, bar) => sum + bar.effortMd, 0));
  const capacityMd = roundMd(bars.reduce((sum, bar) => sum + bar.capacityMd, 0));
  const windowFrom = buckets[0]?.from ?? today;
  const windowTo = buckets[buckets.length - 1]?.to ?? today;
  let outside = 0;
  for (const [day, md] of effortByDay) {
    if (day < windowFrom || day > windowTo) outside += md;
  }
  const outsideEffortMd = roundMd(outside);
  const baseNote = 'Man-day ที่ปิดในช่วง (actual MD) เทียบโควตาสุทธิของคนในช่วงกรอง';
  const note =
    effortMd === 0 && outsideEffortMd > 0
      ? `${baseNote} · ไม่มีงานปิดในช่วงนี้ (มี ${formatMdPlain(outsideEffortMd)} MD นอกช่วง)`
      : baseNote;

  return {
    range,
    effortMd,
    capacityMd,
    bookedPct: capacityMd > 0 ? Math.round((effortMd / capacityMd) * 100) : 0,
    bars,
    outsideEffortMd,
    note,
  };
}

interface PulseBucket {
  key: string;
  label: string;
  from: string;
  to: string;
  partial: boolean;
}

export function pulseBuckets(range: OverviewPulseRange, today: string): PulseBucket[] {
  if (range === '8w') {
    const thisMonday = mondayOfWeek(today);
    const buckets: PulseBucket[] = [];
    for (let i = 7; i >= 0; i -= 1) {
      const monday = shiftIsoDay(thisMonday, -7 * i);
      const sunday = shiftIsoDay(monday, 6);
      buckets.push({
        key: monday,
        label: shortDayLabel(monday),
        from: monday,
        to: sunday,
        partial: i === 0,
      });
    }
    return buckets;
  }
  if (range === '6m') {
    const [yearText, monthText] = today.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const buckets: PulseBucket[] = [];
    for (let i = 5; i >= 0; i -= 1) {
      const cursor = new Date(Date.UTC(year, month - 1 - i, 1));
      const y = cursor.getUTCFullYear();
      const m = cursor.getUTCMonth();
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const from = iso(y, m + 1, 1);
      const to = iso(y, m + 1, last);
      buckets.push({
        key: from.slice(0, 7),
        label: MONTHS[m] ?? from.slice(0, 7),
        from,
        to,
        partial: i === 0,
      });
    }
    return buckets;
  }
  const start = shiftIsoDay(today, -6);
  return eachDay(start, today).map((day) => ({
    key: day,
    label: dowLabel(day),
    from: day,
    to: day,
    partial: day === today,
  }));
}

function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  let cursor = from.slice(0, 10);
  const end = to.slice(0, 10);
  while (cursor <= end && days.length < 400) {
    days.push(cursor);
    cursor = shiftIsoDay(cursor, 1);
  }
  return days;
}

function dowLabel(isoDay: string): string {
  const parsed = Date.parse(`${isoDay}T00:00:00Z`);
  if (Number.isNaN(parsed)) return isoDay.slice(8);
  const date = new Date(parsed);
  return `${DOW[date.getUTCDay()]} ${date.getUTCDate()}`;
}

function shortDayLabel(isoDay: string): string {
  const parsed = Date.parse(`${isoDay}T00:00:00Z`);
  if (Number.isNaN(parsed)) return isoDay;
  const date = new Date(parsed);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ''}`.trim();
}

function iso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatMdPlain(value: number): string {
  const rounded = roundMd(value);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
