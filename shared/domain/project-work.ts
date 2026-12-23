import { Ticket, WorkflowStatus } from './models';
import { buildTeamPulse, ticketWorkStance } from './overview-glance';
import { formatMd } from './scoring';
import { resolveProjectKey, resolveProjectLabel, shiftIsoDay, mondayOfWeek } from './work-views';
import { todayInBangkok, workflowStatusOf } from './workflow';
import { displayDate } from './date-display';

/**
 * มุมมองงานตามโปรเจกต์ — นับใบและรวม MD จริง
 * ไม่คำนวณคะแนน และไม่ใช้งบเงิน
 */

export type ProjectHealth = 'closed' | 'overdue' | 'moving' | 'waiting';

export const PROJECT_HEALTH_LABEL: Record<ProjectHealth, string> = {
  closed: 'ปิดแล้ว',
  overdue: 'เลยกำหนด',
  moving: 'เดินงาน',
  waiting: 'รอ',
};

const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export const PROJECT_STAGE_COLUMNS: readonly { status: WorkflowStatus; label: string }[] = [
  { status: 'Backlog', label: 'งานรอเริ่ม' },
  { status: 'In Progress', label: 'กำลังทำ' },
  { status: 'Code Review', label: 'ตรวจโค้ด' },
  { status: 'Ready for QA', label: 'พร้อมตรวจ QA' },
  { status: 'In QA', label: 'กำลังตรวจ QA' },
  { status: 'Reopened', label: 'เปิดซ้ำ' },
  { status: 'Done', label: 'ปิดแล้ว' },
];

/** Thai name of each workflow status, as on the board columns. Data keeps the English value. */
export const WORKFLOW_STATUS_LABEL_TH: Readonly<Record<string, string>> = {
  ...Object.fromEntries(PROJECT_STAGE_COLUMNS.map((c) => [c.status, c.label])),
  Blocked: 'ติดบล็อก',
};

export function workflowStatusLabel(status: string): string {
  return WORKFLOW_STATUS_LABEL_TH[status] ?? status;
}

export interface ProjectRollup {
  projectKey: string;
  label: string;
  total: number;
  closed: number;
  open: number;
  closedPct: number;
  health: ProjectHealth;
  startOn: string | null;
  endOn: string | null;
  /** Nearest due date still ahead among the open tickets. */
  nextDueOn: string | null;
  /** Open tickets past their due date. */
  overdue: number;
  openAssigneeIds: string[];
}

export interface ProjectSlateWeek {
  start: string;
  label: string;
}

export interface ProjectSlateRow extends ProjectRollup {
  barLeft: number | null;
  barWidth: number | null;
}

export interface ProjectSlate {
  from: string;
  to: string;
  weeks: ProjectSlateWeek[];
  today: string;
  todayPct: number;
  rows: ProjectSlateRow[];
  dueSoonCount: number;
}

export interface ProjectWeekBar {
  key: string;
  label: string;
  effortMd: number;
  partial: boolean;
}

export interface ProjectWeekSeries {
  bars: ProjectWeekBar[];
  effortMd: number;
  outsideEffortMd: number;
  empty: boolean;
  note: string;
}

export interface ProjectStageItem {
  id: string;
  title: string;
  assigneeId: string;
}

export interface ProjectStageColumn {
  status: WorkflowStatus;
  label: string;
  total: number;
  items: ProjectStageItem[];
  more: number;
}

const WEEK_COUNT = 16;
const WEEKS_BACK = 8;

function isoDay(raw: string | null | undefined): string | null {
  const day = String(raw ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

function dayNumber(iso: string): number | null {
  const day = isoDay(iso);
  if (!day) return null;
  const parsed = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(parsed) ? null : Math.floor(parsed / 86_400_000);
}

function earliest(values: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const value of values) {
    const day = isoDay(value);
    if (day && (!best || day < best)) best = day;
  }
  return best;
}

function latest(values: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const value of values) {
    const day = isoDay(value);
    if (day && (!best || day > best)) best = day;
  }
  return best;
}

function shortLabel(iso: string): string {
  const parts = iso.split('-');
  const month = MONTHS[Number(parts[1]) - 1] ?? parts[1];
  return `${Number(parts[2])} ${month}`;
}

export function isProjectTicketClosed(ticket: Ticket): boolean {
  return Boolean(ticket.closed) || workflowStatusOf(ticket) === 'Done';
}

/** วันของใบที่ยังไม่ปิด — firstDueOn ก่อน dueOn ตามแคตตาล็อก */
export function openTicketDue(ticket: Ticket): string | null {
  if (isProjectTicketClosed(ticket)) return null;
  return isoDay(ticket.firstDueOn) ?? isoDay(ticket.dueOn);
}

export function projectHealthOf(tickets: readonly Ticket[], today: string): ProjectHealth {
  if (tickets.length > 0 && tickets.every((ticket) => isProjectTicketClosed(ticket))) {
    return 'closed';
  }
  const overdue = tickets.some((ticket) => {
    const due = openTicketDue(ticket);
    return Boolean(due && due < today);
  });
  if (overdue) return 'overdue';
  if (tickets.some((ticket) => ticketWorkStance(ticket) === 'moving')) return 'moving';
  return 'waiting';
}

export function nextDuePhrase(nextDueOn: string | null, today: string): string {
  if (!nextDueOn) return 'ไม่มีกำหนดส่งข้างหน้า';
  const due = dayNumber(nextDueOn);
  const now = dayNumber(today);
  if (due == null || now == null) return `กำหนดส่งถัดไป ${displayDate(nextDueOn)}`;
  const delta = due - now;
  if (delta > 0) return `กำหนดส่งถัดไป ${displayDate(nextDueOn)} · อีก ${delta} วัน`;
  return `กำหนดส่งถัดไป ${displayDate(nextDueOn)} · วันนี้`;
}

function rollupOf(projectKey: string, tickets: readonly Ticket[], today: string): ProjectRollup {
  const closed = tickets.filter((ticket) => isProjectTicketClosed(ticket)).length;
  const total = tickets.length;
  const openTickets = tickets.filter((ticket) => !isProjectTicketClosed(ticket));
  const assigneeIds: string[] = [];
  for (const ticket of openTickets) {
    const id = ticket.assigneeId?.trim();
    if (id && !assigneeIds.includes(id)) assigneeIds.push(id);
  }
  let nextDueOn: string | null = null;
  let overdue = 0;
  for (const ticket of openTickets) {
    const due = openTicketDue(ticket);
    if (!due) continue;
    if (due < today) overdue += 1;
    else if (!nextDueOn || due < nextDueOn) nextDueOn = due;
  }
  return {
    projectKey,
    label: resolveProjectLabel(tickets[0] ?? ({ opProject: projectKey, module: '' } as Ticket)),
    total,
    closed,
    open: openTickets.length,
    closedPct: total > 0 ? Math.round((closed / total) * 100) : 0,
    health: projectHealthOf(tickets, today),
    startOn: earliest(tickets.flatMap((ticket) => [ticket.actualStartOn, ticket.firstDueOn, ticket.dueOn])),
    endOn: latest(tickets.flatMap((ticket) => [ticket.dueOn, ticket.firstDueOn, ticket.closedOn])),
    nextDueOn,
    overdue,
    openAssigneeIds: assigneeIds,
  };
}

export function buildProjectRollups(tickets: readonly Ticket[], today = todayInBangkok()): ProjectRollup[] {
  const groups = new Map<string, Ticket[]>();
  for (const ticket of tickets) {
    const key = resolveProjectKey(ticket);
    const list = groups.get(key);
    if (list) list.push(ticket);
    else groups.set(key, [ticket]);
  }
  return [...groups.entries()]
    .map(([key, list]) => rollupOf(key, list, today))
    .sort((a, b) => (a.startOn ?? '9999').localeCompare(b.startOn ?? '9999') || a.label.localeCompare(b.label));
}

function slateWindow(today: string): { from: string; to: string; weeks: ProjectSlateWeek[] } {
  const firstMonday = shiftIsoDay(mondayOfWeek(today), -WEEKS_BACK * 7);
  const weeks: ProjectSlateWeek[] = [];
  for (let index = 0; index < WEEK_COUNT; index += 1) {
    const start = shiftIsoDay(firstMonday, index * 7);
    weeks.push({ start, label: shortLabel(start) });
  }
  return { from: firstMonday, to: shiftIsoDay(firstMonday, WEEK_COUNT * 7), weeks };
}

function clampBar(
  startOn: string | null,
  endOn: string | null,
  from: string,
  to: string,
  today: string,
): { left: number; width: number } | null {
  if (!startOn || !endOn) return null;
  const span = (dayNumber(to) ?? 0) - (dayNumber(from) ?? 0);
  const start = dayNumber(startOn);
  const end = dayNumber(endOn);
  const axisStart = dayNumber(from);
  if (span <= 0 || start == null || end == null || axisStart == null) return null;
  const axisEnd = axisStart + span - 1;
  const todayN = dayNumber(today);
  if (end < axisStart) {
    const through =
      todayN != null && todayN >= axisStart
        ? ((Math.min(todayN, axisEnd) - axisStart + 1) / span) * 100
        : 12;
    return { left: 0, width: Math.min(100, Math.max(12, through)) };
  }
  if (start > axisEnd) return { left: 88, width: 12 };
  const clampedStart = Math.max(start, axisStart);
  const clampedEnd = Math.min(end, axisEnd);
  const left = ((clampedStart - axisStart) / span) * 100;
  const width = Math.max(6, ((clampedEnd - clampedStart + 1) / span) * 100);
  const safeLeft = Math.min(Math.max(left, 0), 94);
  return { left: safeLeft, width: Math.min(width, 100 - safeLeft) };
}

export function buildProjectSlate(tickets: readonly Ticket[], today = todayInBangkok()): ProjectSlate {
  const window = slateWindow(today);
  const span = (dayNumber(window.to) ?? 0) - (dayNumber(window.from) ?? 0);
  const todayNumber = dayNumber(today);
  const fromNumber = dayNumber(window.from);
  const todayPct =
    span > 0 && todayNumber != null && fromNumber != null
      ? Math.min(100, Math.max(0, ((todayNumber - fromNumber) / span) * 100))
      : 0;
  const soonUntil = shiftIsoDay(today, 14);
  const rows: ProjectSlateRow[] = [];
  for (const rollup of buildProjectRollups(tickets, today)) {
    const overlaps = Boolean(
      rollup.startOn && rollup.endOn && rollup.startOn < window.to && rollup.endOn >= window.from,
    );
    if (!overlaps && rollup.open === 0) continue;
    const bar = clampBar(rollup.startOn, rollup.endOn, window.from, window.to, today);
    rows.push({
      ...rollup,
      barLeft: bar?.left ?? null,
      barWidth: bar?.width ?? null,
    });
  }
  const dueSoonCount = rows.filter(
    (row) => row.health !== 'closed' && row.nextDueOn != null && row.nextDueOn >= today && row.nextDueOn < soonUntil,
  ).length;
  return { ...window, today, todayPct, rows, dueSoonCount };
}

export function projectClosedWeekSeries(tickets: readonly Ticket[], today = todayInBangkok()): ProjectWeekSeries {
  const pulse = buildTeamPulse(tickets ?? [], [], [], '8w', today);
  const bars = pulse.bars.map((bar) => ({
    key: bar.key,
    label: bar.label,
    effortMd: bar.effortMd,
    partial: bar.partial,
  }));
  const empty = bars.every((bar) => bar.effortMd === 0);
  const note =
    empty && pulse.outsideEffortMd > 0
      ? `ยังไม่มี MD ที่ปิดใน 8 สัปดาห์นี้ (มี ${formatMd(pulse.outsideEffortMd)} MD นอกช่วง)`
      : empty
        ? 'ยังไม่มี MD ที่ปิดใน 8 สัปดาห์นี้'
        : 'Man-day ที่ปิดในแต่ละสัปดาห์ (actual MD)';
  return {
    bars,
    effortMd: pulse.effortMd,
    outsideEffortMd: pulse.outsideEffortMd,
    empty,
    note,
  };
}

export function projectStageColumns(tickets: readonly Ticket[], limit = 6): ProjectStageColumn[] {
  return PROJECT_STAGE_COLUMNS.map((column) => {
    const matched = tickets.filter((ticket) => workflowStatusOf(ticket) === column.status);
    return {
      status: column.status,
      label: column.label,
      total: matched.length,
      items: matched.slice(0, limit).map((ticket) => ({
        id: ticket.id,
        title: (ticket.title?.trim() || ticket.note?.trim() || ticket.module || ticket.id).slice(0, 80),
        assigneeId: ticket.assigneeId?.trim() ?? '',
      })),
      more: Math.max(0, matched.length - limit),
    };
  });
}
