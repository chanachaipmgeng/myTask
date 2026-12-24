import {
  Person,
  Ticket,
  Track,
  TrackCode,
  normalizeTrack,
  trackDisplayLabel,
  WORKFLOW_STATUSES,
  WorkflowStatus,
} from './models';
import { interruptedByLabel } from './interrupts';
import { lateOpeningLabel } from './late-opening';
import { slugifyTeamName, teamLabelForId } from './op-team-staging';
import { evaluatePolicySla, PolicySlaEvaluation } from './policy-sla';
import { isOnHold, todayInBangkok, workflowStatusOf } from './workflow';
import { HolidaySet, isWorkingDay, publicHolidays } from './work-calendar';
import { sizeDisplayLabel } from './size-suggest';
import { displayDate } from './date-display';
import { closedCountLabel, splitDoneByWindow } from './closed-window';
import { missesProgrammer } from './ticket-owner';

export type WorkTrackFilter = Track | TrackCode | 'All';

/** ถังวันส่งสำหรับจัดกลุ่มงานค้าง */
export type DueBucket = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'later' | 'stale' | 'all';

export type WorkFilterOptions = {
  track?: WorkTrackFilter;
  query?: string;
  /** When set, keep only tickets assigned to this person. */
  assigneeId?: string;
  /**
   * ผู้รับหลายคน ถ้ามีอย่างน้อยหนึ่งรหัสจะใช้ชุดนี้แทน `assigneeId`
   * อาร์เรย์ว่าง = ไม่ล็อกคน (ทุกคนในขอบเขตอื่น) ไม่ใช่รายการว่าง
   */
  assigneeIds?: readonly string[];
  today?: string;
  /** กรองตามทีมของผู้รับ (Person.teamId หรือ fallback สายงาน) */
  teamId?: string;
  /**
   * ทีมที่ผู้ดูเห็นได้ (WorkspaceScope.allowedTeams) — ใช้เมื่อไม่ได้เลือกทีม ให้ตัวเลขตรงกับภาพรวม/ทีม
   * ไม่ส่งหรือว่าง = ไม่จำกัด
   */
  teamIds?: readonly string[];
  /** สมาชิกกลุ่ม myProject ที่เลือกบนแถบหลัก — ไม่ส่ง = ไม่กรองตามกลุ่ม */
  groupPersonIds?: readonly string[];
  /** กรองตามโปรเจกต์ OpenProject / โมดูล — รองรับหลายค่าคั่นด้วยจุลภาค */
  opProject?: string;
  /** Expanded project keys (id / identifier / name) matching the selected opProject(s). */
  opProjectKeys?: readonly string[];
  /** กรองตามชนิดใบงานจริงจาก OpenProject (opType) หรือ TicketType — รองรับหลายค่าคั่นด้วยจุลภาค */
  opType?: string;
  /** กรองตามความสำคัญ (Priority) — รองรับหลายค่าคั่นด้วยจุลภาค */
  priority?: string;
  /** กรองถังวันส่ง (all = ไม่กรอง) */
  dueBucket?: DueBucket;
  /** สถานะใบงาน: 'unclosed' (ยังไม่ปิด - ค่าเริ่ม), 'closed' (ปิดแล้ว), 'all' (ทั้งหมด) */
  statusScope?: 'unclosed' | 'closed' | 'all';
  /** จันทร์ของสัปดาห์ที่กำลังดู (YYYY-MM-DD) — กรอง due ในสัปดาห์ + เกินกำหนดที่ยังค้าง */
  weekStart?: string;
  /** รายชื่อคนสำหรับแมป assignee → teamId (จำเป็นเมื่อใช้ teamId) */
  people?: readonly Person[];
};

export const DUE_BUCKET_LABELS: Record<Exclude<DueBucket, 'all'>, string> = {
  overdue: 'เกินกำหนด',
  today: 'วันนี้',
  tomorrow: 'พรุ่งนี้',
  thisWeek: 'สัปดาห์นี้',
  later: 'หลังจากนี้',
  stale: 'ค้างนาน',
};

export const DUE_BUCKET_ORDER: Exclude<DueBucket, 'all'>[] = [
  'overdue',
  'today',
  'tomorrow',
  'thisWeek',
  'later',
  'stale',
];

/**
 * Open tickets whose due date passed more than this many days ago are「ค้างนาน」: usually left open
 * after the work moved on. They are kept apart from the overdue warning so it shows recent slips.
 */
export const STALE_OVERDUE_DAYS = 90;

/** Where every「เลยกำหนด」number comes from — shown next to those numbers. */
export const OVERDUE_RULE_HINT = 'นับจากวันส่งล่าสุดของใบที่ยังเปิด';

export type OverdueAge = 'recent' | 'stale';

/**
 * Order for capped views (board columns, Gantt): what needs attention now first.
 * Recent slips and anything due in the next two weeks, then later dues, then no due date,
 * then tickets late for months and past-due ones on hold or done; earliest due first within each group. Stable for ties.
 */
export function attentionOrder<T extends Ticket>(tickets: readonly T[], today = todayInBangkok()): T[] {
  const soon = addCalendarDaysIso(today, 14);
  const rank = (t: Ticket): number => {
    const age = overdueAgeOf(t, today);
    if (age === 'stale') return 3;
    if (age === 'recent') return 0;
    const due = ticketDueDay(t);
    if (!due) return 2;
    // Past due but not "overdue": on hold or done, so nobody has to act on it now.
    if (due < today) return 3;
    return due <= soon ? 0 : 1;
  };
  return tickets
    .map((t, i) => ({ t, i, r: rank(t), d: ticketDueDay(t) ?? '9999-12-31' }))
    .sort((a, b) => a.r - b.r || a.d.localeCompare(b.d) || a.i - b.i)
    .map((x) => x.t);
}

/**
 * Order for the capped Gantt: open tickets due closest to today first, on either side of it, because
 * the chart opens around today and the first rows should have a bar there. Upcoming wins a tie;
 * tickets without a due date come after, closed ones last.
 */
export function nearestDueOrder<T extends Ticket>(tickets: readonly T[], today = todayInBangkok()): T[] {
  const now = Date.parse(today);
  return tickets
    .map((t, i) => {
      const due = ticketDueDay(t);
      const gap = due ? Date.parse(due) - now : Infinity;
      return { t, i, group: t.closed ? 2 : due ? 0 : 1, distance: Math.abs(gap), late: gap < 0 ? 1 : 0 };
    })
    .sort(
      (a, b) =>
        a.group - b.group ||
        (a.distance === b.distance ? a.late - b.late : a.distance - b.distance) ||
        a.i - b.i,
    )
    .map((x) => x.t);
}

/**
 * The one overdue rule: an open ticket (not closed, not Done, not on hold) whose latest due date
 * (`dueOn`, else `firstDueOn`) is before today. `stale` when it is more than
 * {@link STALE_OVERDUE_DAYS} days late, `null` when it is not overdue.
 */
export function overdueAgeOf(ticket: Ticket, today = todayInBangkok()): OverdueAge | null {
  if (ticket.closed || workflowStatusOf(ticket) === 'Done' || isOnHold(ticket)) return null;
  const due = ticketDueDay(ticket);
  if (!due || due >= today) return null;
  return due < addCalendarDaysIso(today, -STALE_OVERDUE_DAYS) ? 'stale' : 'recent';
}

export interface WorkSummaryCard {
  id: string;
  label: string;
  value: string;
  hint: string;
}

export interface WorkChartPoint {
  x: string;
  y: number;
  text: string;
}

export interface WorkWipBar {
  personId: string;
  nickname: string;
  openCount: number;
  openMd: number;
}

export interface WorkSummaryView {
  cards: WorkSummaryCard[];
  statusShare: WorkChartPoint[];
  trackShare: WorkChartPoint[];
  wipBars: WorkWipBar[];
}

export interface WorkGanttTask {
  TaskID: string;
  TaskName: string;
  ParentID: string | null;
  /** ขอบซ้าย/ขวาของแท่งบนแกนเวลา · ไม่ส่งจำนวนวันไปด้วย เพราะแผนภูมินับเองคนละแบบแล้วเลื่อนวันส่ง */
  StartDate: Date | null;
  EndDate: Date | null;
  /** วันเริ่มและกำหนดส่งของใบ (YYYY-MM-DD) ที่ตารางแสดง · ว่างได้เมื่อใบไม่มี */
  StartOn: string | null;
  DueOn: string | null;
  BaselineStartDate: Date | null;
  BaselineEndDate: Date | null;
  Progress: number;
  ResourceInfo: { resourceId: string; resourceName: string }[];
  slipped: boolean;
  closed: boolean;
  track: Track;
}

export interface WorkBacklogRow {
  id: string;
  title: string;
  trackLabel: string;
  type: string;
  size: string;
  estimateMd: number;
  assignee: string;
  status: string;
}

export interface WorkListRow {
  id: string;
  workLabel: string;
  title: string;
  type: string;
  assignee: string;
  status: string;
  priorityLabel: string;
  size: string;
  dueOnLabel: string;
  receiptDateLabel: string;
  alertDateLabel: string;
  policyDateLabel: string;
  replyDateLabel: string;
  policySlaLabel: string;
  policySlaTone: PolicySlaEvaluation['tone'];
  policyAuto: boolean;
  closedOnLabel: string;
  unplannedLabel: string;
  /** Urgent tickets that interrupted this one (from myProject). */
  interruptedByLabel: string;
  /** Opened in myProject after the work was done; empty for most tickets. */
  lateOpeningLabel: string;
  weekOffsetLabel: string;
  track: Track;
  projectLabel: string;
  teamLabel: string;
  teamId: string;
  opProject: string;
}

export interface OpenWorkItem {
  id: string;
  title: string;
  assignee: string;
  status: string;
  dueOn: string | null;
  projectLabel: string;
  teamLabel: string;
  track: Track;
  estimateMd: number;
  bucket: Exclude<DueBucket, 'all'>;
}

export interface OpenWorkProjectGroup {
  projectKey: string;
  projectLabel: string;
  items: OpenWorkItem[];
  totalCount?: number;
}

export interface OpenWorkBucketGroup {
  bucket: Exclude<DueBucket, 'all'>;
  label: string;
  count: number;
  projects: OpenWorkProjectGroup[];
}

export interface OpenWorkGroupedView {
  buckets: OpenWorkBucketGroup[];
  counts: Record<Exclude<DueBucket, 'all'>, number>;
  totalOpen: number;
}

function parseDay(iso: string | null | undefined): Date | null {
  if (!iso) {
    return null;
  }
  const dayStr = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    return null;
  }
  const t = Date.parse(`${dayStr}T00:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** เลื่อนวันปฏิทินแบบ YYYY-MM-DD (pure UTC calendar math ไม่เพี้ยนข้าม timezone) */
export function shiftIsoDay(isoDay: string, days: number): string {
  const base = parseDay(isoDay.slice(0, 10)) ?? parseDay(todayInBangkok());
  if (!base) {
    return isoDay.slice(0, 10);
  }
  return addDays(base, days).toISOString().slice(0, 10);
}

/** จันทร์ของสัปดาห์ที่วันนั้นอยู่ (ISO week Mon–Sun) */
export function mondayOfWeek(isoDay?: string): string {
  const day = (isoDay ?? todayInBangkok()).slice(0, 10);
  const d = parseDay(day);
  if (!d) {
    return day;
  }
  const wd = d.getUTCDay();
  const offset = wd === 0 ? -6 : 1 - wd;
  return addDays(d, offset).toISOString().slice(0, 10);
}

export function fridayOfWeek(mondayIso: string): string {
  return shiftIsoDay(mondayIso.slice(0, 10), 4);
}

/** ทีมของผู้รับ — สอดคล้องกับ team-visibility.ts: ใช้ teamId ก่อน แล้วค่อย department / สายงาน */
export function resolvePersonTeamId(person: Person | undefined, ticketTrack?: Track): string {
  const raw = person?.teamId?.trim();
  if (raw) {
    return raw;
  }
  const dept = person?.department?.trim();
  if (dept) {
    return slugifyTeamName(dept);
  }
  const track = person?.track ?? ticketTrack;
  if (track) {
    const code = normalizeTrack(track);
    if (code === 'RND') return 'rd';
    if (code === 'IMP') return 'implement';
    return code.toLowerCase();
  }
  return 'unassigned';
}

export function resolveTeamLabel(
  teamId: string,
  person?: Person,
  teams?: readonly { id: string; name?: string | null }[],
): string {
  if (person?.department?.trim()) {
    return person.department.trim();
  }
  return teamLabelForId(teamId, teams);
}

export function resolveProjectKey(ticket: Ticket): string {
  const op = ticket.opProject?.trim();
  if (op) {
    return op;
  }
  const mod = ticket.module?.trim();
  if (mod) {
    return mod;
  }
  return '';
}

export function resolveProjectLabel(ticket: Ticket): string {
  const key = resolveProjectKey(ticket);
  return key || 'ไม่มีโปรเจกต์';
}

export function ticketDueDay(ticket: Ticket): string | null {
  const raw = ticket.dueOn ?? ticket.firstDueOn ?? null;
  return raw ? raw.slice(0, 10) : null;
}

/** จัดถังวันส่งเทียบวันนี้และจันทร์ของสัปดาห์ (ค่าเริ่ม = สัปดาห์ของ today) */
export function dueBucketOf(
  ticket: Ticket,
  today = todayInBangkok(),
  weekStart = mondayOfWeek(today),
): Exclude<DueBucket, 'all'> {
  const due = ticketDueDay(ticket);
  if (!due) {
    return 'later';
  }
  if (due < today) {
    return due < addCalendarDaysIso(today, -STALE_OVERDUE_DAYS) ? 'stale' : 'overdue';
  }
  if (due === today) {
    return 'today';
  }
  const tomorrow = shiftIsoDay(today, 1);
  if (due === tomorrow) {
    return 'tomorrow';
  }
  const weekEnd = fridayOfWeek(weekStart);
  if (due <= weekEnd) {
    return 'thisWeek';
  }
  return 'later';
}

function matchesTrack(ticket: Ticket, track: WorkTrackFilter): boolean {
  return track === 'All' || normalizeTrack(ticket.track) === normalizeTrack(track);
}

function matchesQuery(ticket: Ticket, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) {
    return true;
  }
  const hay = `${ticket.id} ${ticket.title ?? ''} ${ticket.module} ${ticket.opType ?? ''} ${ticket.type} ${ticket.opProject ?? ''}`.toLowerCase();
  return hay.includes(q);
}

function peopleById(people: readonly Person[] | undefined): Map<string, Person> {
  const map = new Map<string, Person>();
  for (const person of people ?? []) {
    map.set(person.id, person);
    if (person.openprojectUserId != null) {
      map.set(`op:${person.openprojectUserId}`, person);
    }
  }
  return map;
}

export function filterWorkTickets(
  tickets: readonly Ticket[],
  options?: WorkFilterOptions,
): Ticket[] {
  const track = options?.track ?? 'All';
  const query = options?.query ?? '';
  const selectedAssignees = (options?.assigneeIds ?? [])
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
  const singleAssignee = options?.assigneeId?.trim() ?? '';
  const assigneeAllow =
    selectedAssignees.length > 0
      ? new Set(selectedAssignees)
      : singleAssignee
        ? new Set([singleAssignee])
        : null;
  const teamId = options?.teamId?.trim() ?? '';
  const teamAllow = !teamId && options?.teamIds?.length ? new Set(options.teamIds) : null;
  const groupAllow = options?.groupPersonIds ? new Set(options.groupPersonIds) : null;
  const opProject = options?.opProject?.trim() ?? '';
  const opProjectList = (options?.opProjectKeys?.length
    ? options.opProjectKeys
    : opProject.split(',')
  )
    .map((s) => s.trim())
    .filter(Boolean);
  const opProjectSet = opProjectList.length ? new Set(opProjectList) : null;
  const opTypeList = (options?.opType ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const opTypeSet = opTypeList.length ? new Set(opTypeList) : null;
  const priorityList = (options?.priority ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const prioritySet = priorityList.length ? new Set(priorityList) : null;
  const dueBucket = options?.dueBucket ?? 'all';
  const statusScope = options?.statusScope;
  const today = options?.today ?? todayInBangkok();
  const weekStart = options?.weekStart?.trim() || mondayOfWeek(today);
  const peopleMap = peopleById(options?.people);

  return tickets.filter((ticket) => {
    if (statusScope === 'unclosed' && ticket.closed) {
      return false;
    }
    if (statusScope === 'closed' && !ticket.closed) {
      return false;
    }
    if (!matchesTrack(ticket, track) || !matchesQuery(ticket, query)) {
      return false;
    }
    if (assigneeAllow && !assigneeAllow.has((ticket.assigneeId ?? '').trim())) {
      return false;
    }
    if (groupAllow && !groupAllow.has((ticket.assigneeId ?? '').trim())) {
      return false;
    }
    if (opTypeSet) {
      const displayType = (ticket.opType ?? '').trim() || ticket.type;
      if (!opTypeSet.has(displayType) && !opTypeSet.has(ticket.type)) {
        return false;
      }
    }
    if (prioritySet) {
      const p = (ticket.priority ?? '').trim().toLowerCase();
      if (!p || !prioritySet.has(p)) {
        return false;
      }
    }
    if (teamId) {
      const person = ticket.assigneeId ? peopleMap.get(ticket.assigneeId) : undefined;
      if (resolvePersonTeamId(person, ticket.track) !== teamId) {
        return false;
      }
    } else if (teamAllow) {
      const person = ticket.assigneeId ? peopleMap.get(ticket.assigneeId) : undefined;
      if (!teamAllow.has(resolvePersonTeamId(person, ticket.track))) {
        return false;
      }
    }
    if (opProjectSet) {
      const key = resolveProjectKey(ticket);
      if (opProject === '__none__') {
        if (key) {
          return false;
        }
      } else if (!opProjectSet.has(key) && !opProjectSet.has(resolveProjectLabel(ticket))) {
        return false;
      }
    }
    // weekStart ใช้กำหนดขอบเขตถัง «สัปดาห์นี้» — ไม่ตัดใบ due นอกสัปดาห์ออกจาก Board/List
    if (dueBucket !== 'all') {
      if (dueBucketOf(ticket, today, weekStart) !== dueBucket) {
        return false;
      }
    }
    return true;
  });
}

/** รายการโปรเจกต์จากใบในมุมมอง (ก่อนกรองโปรเจกต์) */
export function listWorkProjectOptions(tickets: readonly Ticket[]): { id: string; label: string }[] {
  const map = new Map<string, string>();
  for (const ticket of tickets) {
    const key = resolveProjectKey(ticket);
    const label = resolveProjectLabel(ticket);
    const id = key || '__none__';
    if (!map.has(id)) {
      map.set(id, label);
    }
  }
  return [...map.entries()]
    .map(([id, label]) => ({ id: id === '__none__' ? '' : id, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'th'));
}

/**
 * จัดกลุ่มใบเปิดตามถังวันส่ง แล้ว subgroup ตามโปรเจกต์
 */
export function groupOpenWorkByDueBucket(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options?: WorkFilterOptions,
): OpenWorkGroupedView {
  const today = options?.today ?? todayInBangkok();
  const weekStart = options?.weekStart?.trim() || mondayOfWeek(today);
  const filtered = filterWorkTickets(tickets, {
    ...options,
    today,
    weekStart: options?.weekStart,
    people: options?.people ?? people,
    // จัดกลุ่มใช้ถังเอง — ไม่ซ้ำกรอง dueBucket จาก options เมื่อต้องการภาพรวม
    dueBucket: 'all',
  }).filter((ticket) => !ticket.closed);

  const counts: Record<Exclude<DueBucket, 'all'>, number> = {
    overdue: 0,
    today: 0,
    tomorrow: 0,
    thisWeek: 0,
    later: 0,
    stale: 0,
  };
  const byBucket = new Map<Exclude<DueBucket, 'all'>, Ticket[]>();
  for (const bucket of DUE_BUCKET_ORDER) {
    byBucket.set(bucket, []);
  }
  const names = new Map(people.map((person) => [person.id, person]));
  for (const ticket of filtered) {
    const bucket = dueBucketOf(ticket, today, weekStart);
    counts[bucket] += 1;
    byBucket.get(bucket)!.push(ticket);
  }

  const wanted = options?.dueBucket && options.dueBucket !== 'all' ? [options.dueBucket] : DUE_BUCKET_ORDER;
  const buckets: OpenWorkBucketGroup[] = wanted.map((bucket) => {
    const list = byBucket.get(bucket) ?? [];
    const projectMap = new Map<string, OpenWorkItem[]>();
    for (const ticket of list) {
      const person = ticket.assigneeId ? names.get(ticket.assigneeId) : undefined;
      const teamId = resolvePersonTeamId(person, ticket.track);
      const projectKey = resolveProjectKey(ticket) || '__none__';
      const item: OpenWorkItem = {
        id: ticket.id,
        title: ticket.title?.trim() || ticket.module || ticket.id,
        assignee: person?.nickname ?? (ticket.assigneeId || 'ยังไม่มีผู้รับ'),
        status: workflowStatusOf(ticket),
        dueOn: ticketDueDay(ticket),
        projectLabel: resolveProjectLabel(ticket),
        teamLabel: resolveTeamLabel(teamId, person),
        track: ticket.track,
        estimateMd: ticket.estimateMd || 0,
        bucket,
      };
      const arr = projectMap.get(projectKey) ?? [];
      arr.push(item);
      projectMap.set(projectKey, arr);
    }
    const projects: OpenWorkProjectGroup[] = [...projectMap.entries()]
      .map(([projectKey, items]) => ({
        projectKey: projectKey === '__none__' ? '' : projectKey,
        projectLabel: items[0]?.projectLabel ?? 'ไม่มีโปรเจกต์',
        totalCount: items.length,
        items: items
          .sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') || a.id.localeCompare(b.id))
          .slice(0, 6),
      }))
      .sort((a, b) => (b.totalCount ?? 0) - (a.totalCount ?? 0) || a.projectLabel.localeCompare(b.projectLabel, 'th'))
      .slice(0, 10);
    return {
      bucket,
      label: DUE_BUCKET_LABELS[bucket],
      count: list.length,
      projects,
    };
  });

  return {
    buckets: buckets.filter((b) => b.count > 0 || (options?.dueBucket && options.dueBucket === b.bucket)),
    counts,
    totalOpen: filtered.length,
  };
}

/** Nobody is named to do this ticket: no holder, or a development ticket without a Programmer. */
export function needsOwner(ticket: Ticket): boolean {
  return !(ticket.assigneeId ?? '').trim() || missesProgrammer(ticket);
}

/** Open, not on hold, and due from today to 7 days ahead. */
export function isDueWithinWeek(ticket: Ticket, today: string): boolean {
  if (ticket.closed || workflowStatusOf(ticket) === 'Done' || isOnHold(ticket)) return false;
  const due = ticketDueDay(ticket);
  return !!due && due >= today && due <= addCalendarDaysIso(today, 7);
}

export function workSummaryStats(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options?: WorkFilterOptions,
): WorkSummaryView {
  const filtered = filterWorkTickets(tickets, { ...options, people: options?.people ?? people });
  const today = options?.today ?? todayInBangkok();
  const isDone = (ticket: Ticket) => Boolean(ticket.closed) || workflowStatusOf(ticket) === 'Done';
  const open = filtered.filter((ticket) => !isDone(ticket));
  const closed = filtered.filter((ticket) => isDone(ticket));
  // Recent slips only; tickets late for months are counted apart as「ค้างนาน」.
  const overdue = open.filter((ticket) => overdueAgeOf(ticket, today) === 'recent');
  const overdueStale = open.filter((ticket) => overdueAgeOf(ticket, today) === 'stale').length;
  const overdueAtQa = overdue.filter((ticket) => {
    const status = workflowStatusOf(ticket);
    return status === 'Ready for QA' || status === 'In QA';
  }).length;
  const dueSoon = open.filter((ticket) => isDueWithinWeek(ticket, today)).length;
  const openMd = open.reduce((sum, ticket) => sum + (ticket.estimateMd || 0), 0);

  const statusCounts = new Map<WorkflowStatus, number>();
  for (const status of WORKFLOW_STATUSES) {
    statusCounts.set(status, 0);
  }
  for (const ticket of filtered) {
    const status = workflowStatusOf(ticket);
    statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1);
  }
  const statusShare = WORKFLOW_STATUSES.map((status) => {
    const y = statusCounts.get(status) ?? 0;
    return { x: status, y, text: `${status} ${y}` };
  }).filter((point) => point.y > 0);

  const trackCounts = new Map<string, number>();
  for (const ticket of filtered) {
    const label = trackDisplayLabel(ticket.track);
    trackCounts.set(label, (trackCounts.get(label) ?? 0) + 1);
  }
  const trackShare: WorkChartPoint[] = [...trackCounts.entries()]
    .map(([label, y]) => ({ x: label, y, text: `${label} ${y}` }))
    .filter((point) => point.y > 0);

  const names = new Map(people.map((person) => [person.id, person.nickname]));
  const byPerson = new Map<string, { openCount: number; openMd: number }>();
  for (const ticket of open) {
    if (!ticket.assigneeId) {
      continue;
    }
    const row = byPerson.get(ticket.assigneeId) ?? { openCount: 0, openMd: 0 };
    row.openCount += 1;
    row.openMd += ticket.estimateMd || 0;
    byPerson.set(ticket.assigneeId, row);
  }
  const wipBars = [...byPerson.entries()]
    .map(([personId, row]) => ({
      personId,
      nickname: names.get(personId) ?? personId,
      openCount: row.openCount,
      openMd: Math.round(row.openMd * 100) / 100,
    }))
    .sort((a, b) => b.openMd - a.openMd || b.openCount - a.openCount)
    .slice(0, 8);

  return {
    cards: [
      // Open/closed counts already sit on the status chips above the cards — the cards show what the chips do not.
      {
        id: 'dueSoon',
        label: 'ครบกำหนดใน 7 วัน',
        value: dueSoon.toLocaleString('en-US'),
        hint: 'ใบที่ยังเปิด วันส่งตั้งแต่วันนี้ถึงอีก 7 วัน',
      },
      {
        id: 'overdue',
        label: `เลยกำหนดไม่เกิน ${STALE_OVERDUE_DAYS} วัน`,
        value: overdue.length.toLocaleString('en-US'),
        hint:
          `${OVERDUE_RULE_HINT} · อยู่ขั้น QA แล้ว ${overdueAtQa} ใบ` +
          (overdueStale > 0 ? ` · ค้างนานอีก ${overdueStale.toLocaleString('en-US')} ใบ แยกไว้ที่ถัง「ค้างนาน」` : ''),
      },
      {
        id: 'needsOwner',
        label: 'รอใส่ Programmer (งานเปิด)',
        value: open.filter(needsOwner).length.toLocaleString('en-US'),
        hint: 'ใบที่ยังเปิดในขอบเขตนี้และยังไม่ระบุคนทำ · ใส่ให้ครบก่อนปิดใบ คะแนนจึงเข้าคนทำ',
      },
      {
        id: 'openMd',
        label: 'MD งานเปิดทั้งหมด',
        value: `${Number(openMd.toFixed(1)).toLocaleString('en-US')} MD`,
        hint: `ประมาณการของทุกใบที่ยังเปิด ${open.length} ใบ รวมที่ส่ง QA พักไว้ และค้างนาน จึงมากกว่า「ภาระงานในมือ」 · ปิดแล้ว ${closedCountLabel(splitDoneByWindow(closed, today))}`,
      },
    ],
    statusShare,
    trackShare,
    wipBars,
  };
}

/** YYYY-MM-DD shifted by whole calendar days (UTC, no time zone drift). */
function addCalendarDaysIso(iso: string, days: number): string {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

function sanitizeGanttLabel(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '[')
    .replace(/&gt;/gi, ']')
    .replace(/<([^>]{1,24})>/g, '[$1]')
    .replace(/[<>]/g, '')
    // Last, so that text such as "&amp;lt;" is decoded once, not twice.
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function workGanttTasks(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options?: WorkFilterOptions,
): WorkGanttTask[] {
  const names = new Map(people.map((person) => [person.id, person.nickname]));
  const visible = filterWorkTickets(tickets, { ...options, people: options?.people ?? people }).filter(
    (ticket) => !!(ticket.actualStartOn || ticket.firstDueOn || ticket.dueOn || ticket.closedOn),
  );
  const visibleIds = new Set(visible.map((ticket) => ticket.id));
  return visible.map((ticket) => {
    const started = parseDay(ticket.actualStartOn);
    const end =
      parseDay(ticket.closedOn) ??
      parseDay(ticket.dueOn) ??
      parseDay(ticket.firstDueOn) ??
      (started ? addDays(started, Math.max(1, Math.ceil(ticket.estimateMd || 1))) : null);
    // No start date, or one after the due date: one day at the end, so the end stays where it really is.
    const start = started && end && started.getTime() <= end.getTime() ? started : end;
    const baselineStart = parseDay(ticket.firstDueOn) ?? start;
    const baselineEnd =
      baselineStart && ticket.estimateMd > 0
        ? addDays(baselineStart, Math.max(1, Math.ceil(ticket.estimateMd)))
        : parseDay(ticket.dueOn) ?? end;
    const rawParent = ticket.parentId?.trim() || null;
    const parentId = rawParent && rawParent !== ticket.id && visibleIds.has(rawParent) ? rawParent : null;
    return {
      TaskID: ticket.id,
      TaskName: sanitizeGanttLabel(ticket.title?.trim() || ticket.module || ticket.id).slice(0, 80),
      ParentID: parentId,
      StartDate: start,
      EndDate: end,
      StartOn: ticket.actualStartOn?.slice(0, 10) || null,
      DueOn: (ticket.dueOn ?? ticket.firstDueOn)?.slice(0, 10) || null,
      BaselineStartDate: baselineStart,
      BaselineEndDate: baselineEnd,
      Progress: ticket.closed ? 100 : workflowStatusOf(ticket) === 'Backlog' ? 0 : 40,
      ResourceInfo: ticket.assigneeId
        ? [{ resourceId: ticket.assigneeId, resourceName: names.get(ticket.assigneeId) ?? ticket.assigneeId }]
        : [],
      slipped: ticket.weekOffset > 0,
      closed: ticket.closed,
      track: ticket.track,
    };
  });
}

/** เพดานย้อนหลัง/ล่วงหน้าของแกนเวลา Gantt (วัน) — กันวันที่ผิดปกติทำให้แกนยาวจนเรนเดอร์ไม่ไหว */
export const GANTT_WINDOW_MAX_DAYS = 365;

/** ช่วง「ตอนนี้」ที่หน้าจอเปิดมาเจอ: ย้อน 5 วัน ถึงอีก 14 วันข้างหน้า */
const GANTT_FOCUS_LEAD_DAYS = 5;
const GANTT_FOCUS_TAIL_DAYS = 14;

export interface GanttTimelineWindow {
  /** ขอบซ้ายของแกนเวลา — ครอบแท่งงานที่เก่าที่สุด (ไม่เกินเพดานย้อนหลัง) */
  start: Date;
  /** ขอบขวาของแกนเวลา — ครอบแท่งงานที่ไกลที่สุดและวันนี้ */
  end: Date;
  /** วันที่เลื่อนมาแสดงตอนเปิด: ก่อนวันนี้เล็กน้อย หรือแท่งที่ใกล้วันนี้ที่สุดเมื่อช่วงนี้ไม่มีงาน */
  focus: Date;
  today: Date;
  /** ใบที่ทั้งแท่งอยู่ก่อนขอบซ้ายเพราะเก่าเกินเพดาน — ต้องบอกผู้ใช้ ไม่ซ่อนเงียบ */
  hiddenBeforeStart: number;
}

/**
 * ช่วงแกนเวลาของ Gantt: ทุกแถวในตารางต้องมีแท่งให้เห็น จึงเริ่มจากงานที่เก่าที่สุด
 * (ใบค้างนานคือใบที่หัวหน้าต้องเห็น) แล้วให้หน้าจอเลื่อนมาที่ `focus` ใกล้วันนี้
 */
export function ganttTimelineWindow(
  tasks: readonly Pick<WorkGanttTask, 'StartDate' | 'EndDate' | 'BaselineStartDate' | 'BaselineEndDate'>[],
  todayIso: string,
  maxDays: number = GANTT_WINDOW_MAX_DAYS,
): GanttTimelineWindow {
  const today = parseDay(todayIso) ?? parseDay(todayInBangkok()) ?? new Date();
  const floor = addDays(today, -maxDays).getTime();
  const ceiling = addDays(today, maxDays).getTime();
  const nowFrom = addDays(today, -GANTT_FOCUS_LEAD_DAYS).getTime();
  const nowTo = addDays(today, GANTT_FOCUS_TAIL_DAYS).getTime();
  let earliest = nowFrom;
  let latest = nowTo;
  let hiddenBeforeStart = 0;
  let overlapsNow = false;
  let latestPastEnd: number | null = null;
  let earliestFutureStart: number | null = null;
  for (const task of tasks) {
    const starts = [task.StartDate, task.BaselineStartDate].filter((d): d is Date => d instanceof Date);
    const ends = [task.EndDate, task.BaselineEndDate, ...starts].filter((d): d is Date => d instanceof Date);
    if (!ends.length) {
      continue;
    }
    const taskEnd = Math.max(...ends.map((d) => d.getTime()));
    if (taskEnd < floor) {
      hiddenBeforeStart += 1;
      continue;
    }
    const taskStart = Math.min(...(starts.length ? starts : ends).map((d) => d.getTime()));
    earliest = Math.min(earliest, taskStart);
    latest = Math.max(latest, taskEnd);
    // จุดเปิดจอดูจากแท่งงานจริง — เส้นแผนเดิม (baseline) เป็นเส้นรองที่ยาวเลยแท่งได้
    const barStart = task.StartDate instanceof Date ? task.StartDate.getTime() : taskStart;
    const barEnd = task.EndDate instanceof Date ? task.EndDate.getTime() : taskEnd;
    if (barEnd < nowFrom) {
      latestPastEnd = Math.max(latestPastEnd ?? barEnd, barEnd);
    } else if (barStart > nowTo) {
      earliestFutureStart = Math.min(earliestFutureStart ?? barStart, barStart);
    } else {
      overlapsNow = true;
    }
  }
  const start = addDays(new Date(Math.max(earliest, floor)), -2);
  const end = addDays(new Date(Math.min(latest, ceiling)), 2);
  // ไม่มีแท่งช่วงนี้เลย → เปิดที่แท่งที่ใกล้วันนี้ที่สุด แทนการเปิดแกนเวลาว่าง
  let focusMs = nowFrom;
  if (!overlapsNow) {
    const pastGap = latestPastEnd === null ? Infinity : nowFrom - latestPastEnd;
    const futureGap = earliestFutureStart === null ? Infinity : earliestFutureStart - nowTo;
    if (latestPastEnd !== null && pastGap <= futureGap) {
      focusMs = addDays(new Date(latestPastEnd), -GANTT_FOCUS_TAIL_DAYS).getTime();
    } else if (earliestFutureStart !== null) {
      focusMs = addDays(new Date(earliestFutureStart), -2).getTime();
    }
  }
  const focus = new Date(Math.min(Math.max(focusMs, start.getTime()), end.getTime()));
  return { start, end, focus, today, hiddenBeforeStart };
}

export type GanttDateEditResult =
  | { ok: true; ticket: Ticket }
  | { ok: false; message: string };

/**
 * Updates actualStartOn and dueOn on an open ticket from Gantt timeline edits.
 * Never overwrites firstDueOn (locked initial promise) and rejects edits on closed tickets.
 */
export interface GanttBarDays {
  start: string | null | undefined;
  due: string | null | undefined;
}

/**
 * วันที่ผู้ใช้แก้จริงบน Gantt — แผนภูมิเลื่อนอีกวันให้เองเพื่อคงความยาวแท่ง ค่านั้นห้ามบันทึก
 * คืน null เมื่อไม่มีวันไหนเปลี่ยน (เช่นลากแถบความคืบหน้า)
 */
export function ganttDateChanges(
  shown: GanttBarDays & { hasStart: boolean },
  edited: GanttBarDays,
  action?: string,
): { startDate?: string | null; dueDate?: string | null } | null {
  const startChanged = edited.start !== undefined && edited.start !== shown.start;
  const dueChanged = edited.due !== undefined && edited.due !== shown.due;
  if (!startChanged && !dueChanged) {
    return null;
  }
  if (startChanged && action === 'CellEditing') {
    return { startDate: edited.start };
  }
  if (startChanged && dueChanged && !shown.hasStart) {
    return { dueDate: edited.due };
  }
  return {
    ...(startChanged ? { startDate: edited.start } : {}),
    ...(dueChanged ? { dueDate: edited.due } : {}),
  };
}

export function applyGanttDateEdit(
  ticket: Ticket,
  edit: { startDate?: string | null; dueDate?: string | null },
): GanttDateEditResult {
  if (ticket.closed) {
    return { ok: false, message: 'ใบงานปิดแล้ว แก้ไขวันบน Timeline ไม่ได้' };
  }
  const nextStart = edit.startDate !== undefined ? edit.startDate : (ticket.actualStartOn ?? null);
  const nextDue = edit.dueDate !== undefined ? edit.dueDate : (ticket.dueOn ?? null);
  if (nextStart && nextDue && nextDue < nextStart) {
    return { ok: false, message: 'วันครบกำหนดต้องไม่ก่อนวันเริ่ม' };
  }
  return {
    ok: true,
    ticket: {
      ...ticket,
      actualStartOn: nextStart,
      dueOn: nextDue,
      firstDueOn: ticket.firstDueOn ?? nextDue ?? null,
    },
  };
}

export function workBacklogRows(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options?: WorkFilterOptions,
): WorkBacklogRow[] {
  const names = new Map(people.map((person) => [person.id, person.nickname]));
  const personalAssignee = options?.assigneeId?.trim() ?? '';
  return filterWorkTickets(tickets, { ...options, people: options?.people ?? people })
    .filter((ticket) => {
      if (ticket.closed) {
        return false;
      }
      const status = workflowStatusOf(ticket);
      if (personalAssignee) {
        // Personal hub: only my assigned Backlog cards (never team unassigned queue).
        return status === 'Backlog';
      }
      return status === 'Backlog' || ticket.assigneeId === '';
    })
    .map((ticket) => ({
      id: ticket.id,
      title: ticket.title?.trim() || ticket.module || ticket.id,
      trackLabel: trackDisplayLabel(ticket.track),
      type: ticket.opType?.trim() || ticket.type,
      size: sizeDisplayLabel(ticket),
      estimateMd: ticket.estimateMd,
      assignee: ticket.assigneeId ? (names.get(ticket.assigneeId) ?? ticket.assigneeId) : 'ยังไม่มีผู้รับ',
      status: workflowStatusOf(ticket),
    }));
}

export function workListRows(
  tickets: readonly Ticket[],
  people: readonly Person[],
  options?: WorkFilterOptions,
): WorkListRow[] {
  const peopleMap = peopleById(people);
  const today = options?.today ?? todayInBangkok();
  return filterWorkTickets(tickets, { ...options, people: options?.people ?? people }).map((ticket) => {
    const title = ticket.title?.trim() || ticket.module || ticket.id;
    const person = ticket.assigneeId ? peopleMap.get(ticket.assigneeId) : undefined;
    const teamId = resolvePersonTeamId(person, ticket.track);
    const sla = evaluatePolicySla(ticket, today);
    return {
      id: ticket.id,
      workLabel: `${ticket.id} · ${title}`,
      title,
      type: ticket.opType?.trim() || ticket.type,
      assignee: person?.nickname ?? (ticket.assigneeId || 'Unassigned'),
      status: workflowStatusOf(ticket),
      priorityLabel: ticket.priority?.trim() || '—',
      size: sizeDisplayLabel(ticket),
      dueOnLabel: displayDate(ticket.dueOn ?? ticket.firstDueOn),
      receiptDateLabel: displayDate(ticket.receiptDate),
      alertDateLabel: displayDate(ticket.alertDate),
      policyDateLabel: displayDate(ticket.policyDate),
      replyDateLabel: displayDate(ticket.replyDate ?? ticket.devDeliveredOn),
      policySlaLabel: sla.shortLabel,
      policySlaTone: sla.tone,
      policyAuto: Boolean(ticket.slaAutoFilled?.policy),
      closedOnLabel: displayDate(ticket.closedOn),
      unplannedLabel: ticket.unplanned ? 'นอกแผน' : 'ในแผน',
      interruptedByLabel: interruptedByLabel(ticket),
      lateOpeningLabel: lateOpeningLabel(ticket),
      weekOffsetLabel: ticket.weekOffset === 0 ? 'ตรงสัปดาห์' : `เลื่อน +${ticket.weekOffset}`,
      track: ticket.track,
      projectLabel: resolveProjectLabel(ticket),
      teamLabel: resolveTeamLabel(teamId, person),
      teamId,
      opProject: resolveProjectKey(ticket),
    };
  });
}

/**
 * Adds working days to a YYYY-MM-DD date string using pure UTC calendar math.
 * Saturdays, Sundays and company holidays are skipped.
 */
/**
 * Company holidays plus the person's full-day leave: the days an urgent-work due-date shift must skip,
 * so the new date never lands on a day the assignee is away. Half-day leave still counts as working.
 */
export function personDaysOff(
  personLeaves: readonly { leaveDate?: string | null; deductMd?: number | string | null }[],
  holidays: HolidaySet = publicHolidays(),
): HolidaySet {
  const days = new Set(holidays);
  for (const leave of personLeaves) {
    const date = String(leave.leaveDate ?? '').slice(0, 10);
    if (date && Number(leave.deductMd ?? 1) >= 1) days.add(date);
  }
  return days;
}

export function addWorkingDays(
  startDateStr: string | null | undefined,
  daysToAdd: number,
  holidays: HolidaySet = publicHolidays(),
): string {
  const baseStr = (startDateStr ? String(startDateStr).slice(0, 10) : todayInBangkok());
  const date = parseDay(baseStr);
  if (!date) {
    return baseStr;
  }
  const steps = Math.trunc(daysToAdd);
  if (steps <= 0) {
    return date.toISOString().slice(0, 10);
  }
  let added = 0;
  while (added < steps) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (isWorkingDay(date.toISOString().slice(0, 10), holidays)) {
      added++;
    }
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Detects existing active WIP tickets for a person (In Progress or Reopened).
 * Excludes tickets that are already paused or the current ticket itself.
 */
export function detectActiveWipTickets(
  tickets: readonly Ticket[],
  assigneeId: string,
  excludeTicketId?: string,
): Ticket[] {
  if (!assigneeId) return [];
  return tickets.filter((t) => {
    if (t.id === excludeTicketId) return false;
    if (t.assigneeId !== assigneeId) return false;
    if (t.closed) return false;
    if (t.isPaused) return false;
    const st = workflowStatusOf(t);
    return st === 'In Progress' || st === 'Reopened';
  });
}

