import { hasMrData } from './mr-data';
import {
  DisputeStatus,
  EmployeeLeave,
  Ticket,
  TicketAllocation,
  TicketDispute,
  TicketStageLog,
  TrackCode,
  VarianceCode,
  normalizeTrack,
  trackDisplayLabel,
} from './models';
import { Person } from './models';
import {
  DEFAULT_TRACK_WEIGHTS,
  INDEX_TARGET,
  PersonScore,
  ScoreTicketOptions,
  TrackWeights,
  indexTicketsByPerson,
  roundMd,
  scorePerson,
  scorePersonIndexed,
  scoreTicket,
} from './scoring';
import { opinionStarsOrNull } from './opinion-stars';
import { KpiPeriodType, periodBounds, periodScoreOptions, previousPeriodKey, ticketsClosedInPeriod } from './kpi-snapshot';
import { todayInBangkok, workflowStatusOf, workingDaysBetween } from './workflow';

export interface HandoffKpis {
  waitingReviewCount: number;
  waitingReviewOverdue: number;
  /** Waiting for review with no record of since when, so neither inside nor over the SLA. */
  waitingReviewUndated: number;
  waitingQaCount: number;
  waitingQaOverdue: number;
  waitingQaUndated: number;
  /** Calendar days since reaching QA (`readyForQaAt`), over the QA queue: median and longest. */
  qaWaitMedianDays: number;
  qaWaitOldestDays: number;
  /** ใบเปิดที่ติด Blocker จริง (blocker / BLK / ENV) */
  blockedCount: number;
  blockedInfraCount: number;
  /** ใบเปิดที่ถูกตีกลับและรอ Dev แก้ (สถานะ Reopened) — แสดงในแผงงานขวางข้ามทีมด้วย */
  reopenedWaitingCount: number;
  /** Median calendar days the listed tickets have been in their current status; null when none has a date. */
  stageWaitMedianDays: number | null;
  /** Listed tickets whose entry day was never recorded, left out of the median. */
  stageWaitUndated: number;
}

/** Median calendar days the track's open tickets have been in each stage; null when none has a date. */
export interface StageAgingTrackPoint {
  track: string;
  inProgressDays: number | null;
  reviewDays: number | null;
  qaDays: number | null;
  blockedDays: number | null;
  /** Started tickets whose entry day was never recorded: counted here, never guessed. */
  undated: number;
}

export interface BlockerMatrixItem {
  id: string;
  description: string;
  waitingTeam: string;
  blockingTeam: string;
  ticketCount: number;
  ticketIds: string[];
  canPing: boolean;
}

export interface HandoffTicketRow {
  ticketId: string;
  title: string;
  status: string;
  owner: string;
  ownerTrack: string;
  reviewerOrQa: string;
  /** Calendar days in the current status; null when the entry day was never recorded. */
  waitDays: number | null;
  /** Limit in working hours, 8 to a working day. */
  slaHours: number;
  isOverSla: boolean;
  blockerFlag?: string;
  canPing: boolean;
}

export interface HandoffSlaReport {
  kpis: HandoffKpis;
  stageAging: StageAgingTrackPoint[];
  blockerMatrix: BlockerMatrixItem[];
  tickets: HandoffTicketRow[];
}

export interface QualityKpis {
  firstTimeRightPct: number;
  reopenRatePct: number;
  /** ใบที่ปิดแล้วและเคยถูกตีกลับ — ตัวตั้งของ reopenRatePct */
  reopenCount: number;
  /** ใบที่ยังเปิดอยู่และเคยถูกตีกลับ — ไม่อยู่ใน rate (ตัวหารคือใบปิด) แต่ต้องแสดงให้ตรงกับแท็บ Reopen */
  reopenOpenCount: number;
  totalClosed: number;
  bugEscapePct: number;
  bugEscapeCount: number;
  dodEvidencePct: number;
  dodMissingCount: number;
}

export interface DodAuditRow {
  ticketId: string;
  title: string;
  devName: string;
  qaName: string;
  mrLink: string;
  unitTestLabel: string;
  unitTestPassed: boolean;
  stagingVerified: boolean;
  /** Display-only CI hint from linked MR (live pipeline status filled by API when available). */
  ciStatusLabel: string;
  ciPassed: boolean | null;
  dodStatus: 'สมบูรณ์ 100%' | 'หลักฐานไม่ครบ';
  isComplete: boolean;
  /** QA opinion of delivery readiness, 1–5. Not a calculated index. */
  qaReadinessStars: number | null;
}

/** Shown when nobody recorded why a ticket came back. The reopen count and the reason it ran late do not say why. */
export const UNKNOWN_REOPEN_CAUSE = 'ยังไม่ระบุสาเหตุ';

export interface ReopenEscapeRow {
  ticketId: string;
  title: string;
  assignee: string;
  type: string;
  reopenCount: number;
  bugCause: string;
  isBugEscape: boolean;
  notes: string;
}

export interface QualityAuditReport {
  kpis: QualityKpis;
  dodChecklist: DodAuditRow[];
  reopenEscapes: ReopenEscapeRow[];
}

export interface ThreeWayTimeRow {
  ticketId: string;
  title: string;
  assignee: string;
  size: string;
  estimateMd: number;
  openProjectActualMd: number;
  gitlabSpanMd: number;
  ratio: number;
  anomalyType: 'NONE' | 'MISSING_TIME' | 'GHOST_PROGRESS' | 'TIME_MISMATCH' | 'OUTLIER';
  anomalyLabel: string;
  isAnomaly: boolean;
}

export interface ThreeWayTimeReport {
  totalTickets: number;
  /** False while no repository is linked: the Git column and check then say nothing. */
  hasGitData: boolean;
  missingTimeCount: number;
  ghostProgressCount: number;
  overrunCount: number;
  rows: ThreeWayTimeRow[];
}

export interface DisputePreviewResult {
  scoreBefore: number;
  scoreProjected: number;
  scoreDiff: number;
  personIndexBefore: number;
  personIndexProjected: number;
  personIndexDiff: number;
}

export interface PreflightCheckItem {
  stage: number;
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  summary: string;
  detail: string;
}

export interface SnapshotPreviewDiffRow {
  personId: string;
  nickname: string;
  trackLabel: string;
  previousIndex: number;
  currentIndex: number;
  diff: number;
  /** Closed tickets behind each index. 0 = no work to score, which is not a low score. */
  previousTickets: number;
  currentTickets: number;
  isTargetMet: boolean;
  statusLabel: string;
}

/**
 * ready = every gate PASS · review = no FAIL and no pending dispute, but some gate is WARN
 * (freezing is allowed, the warnings should be read first) · blocked = a gate FAILs or a
 * score-review request is still pending.
 */
export type PreflightReadiness = 'ready' | 'review' | 'blocked';

export interface PreflightReport {
  /** Share of gates that PASS (0–100). A WARN gate does not count as passed. */
  overallReadinessScore: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  readiness: PreflightReadiness;
  /** No FAIL gate and no pending dispute. WARN gates do not block freezing. */
  isReadyToFreeze: boolean;
  checks: PreflightCheckItem[];
  previewDiffs: SnapshotPreviewDiffRow[];
  /** Set when the checklist was scoped to one freeze period. */
  period?: PreflightPeriodScope;
}

export interface PreflightPeriodScope {
  type: KpiPeriodType;
  key: string;
  startOn: string;
  endOnExclusive: string;
  /** Period used for the «ดัชนีงวดก่อน» column. */
  previousKey: string;
  /** Tickets closed inside the period — the same set the freeze scores. */
  ticketCount: number;
  closedWithoutMdCount: number;
}

export interface PreflightOptions {
  /** Scope every gate and the preview to tickets closed in this month (YYYY-MM) or quarter (YYYY-Qn). */
  period?: { type: KpiPeriodType; key: string };
  weights?: TrackWeights;
  scoreOptions?: ScoreTicketOptions;
  /** Leave-sync health for gate 4. Without it the gate only checks that people exist. */
  leaveSync?: PreflightLeaveSync;
  /** Today (YYYY-MM-DD), for tests. */
  today?: string;
}

export interface PreflightLeaveSync {
  /** Most recent HR leave sync (ISO timestamp), null when never synced. */
  lastSyncAt: string | null;
  /** Enabled leave sources. */
  sourceCount: number;
  lastStatus: 'ok' | 'error' | null;
  /** Active people not matched to an HR employee code: their leave never reaches the quota. */
  unmappedPeople?: number;
  /** Distinct HR employee codes the leave source returned; omit when unknown. */
  hrEmployeeCodes?: number;
  /** Company holidays on record for the period's year; omit when unknown. */
  holidaysInYear?: number;
}

function shiftDay(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Bangkok calendar date of an ISO timestamp. */
function bangkokDate(isoTs: string): string {
  return todayInBangkok(new Date(isoTs));
}

/**
 * Gate 4: is the leave data complete enough that each person's quota was really reduced?
 * Warns when the HR source is missing or failing, when the last sync does not reach the end of
 * the period (one day of slack for a period still running), when people are not matched to HR,
 * or when the year has no company holidays.
 */
export function leaveReadinessCheck(
  peopleCount: number,
  periodLeaveCount: number,
  bounds: { startOn: string; endOnExclusive: string } | null,
  sync: PreflightLeaveSync | undefined,
  today: string,
): PreflightCheckItem {
  const base = { stage: 4, name: 'ความครบถ้วนของโควตาและวันลา' };
  if (peopleCount === 0) {
    return { ...base, status: 'FAIL', summary: 'ยังไม่มีพนักงานในขอบเขตนี้', detail: 'เพิ่มหรือเปิดใช้พนักงานก่อนล็อกคะแนน' };
  }
  if (!sync) {
    return {
      ...base,
      status: 'PASS',
      summary: `คำนวณปรับลดวันลาของพนักงานทั้ง ${peopleCount} คนแล้ว`,
      detail: `บันทึกข้อมูลวันลาในงวดแล้ว ${periodLeaveCount} รายการ (ไม่ได้ตรวจสถานะการซิงก์วันลา)`,
    };
  }
  const issues: string[] = [];
  const lastDay = bounds ? shiftDay(bounds.endOnExclusive, -1) : today;
  const needThrough = lastDay < today ? lastDay : shiftDay(today, -1);
  const syncedOn = sync.lastSyncAt ? bangkokDate(sync.lastSyncAt) : null;
  if (sync.sourceCount === 0) issues.push('ยังไม่ได้ตั้งค่าแหล่งวันลา (HRPlus)');
  else if (sync.lastStatus === 'error') issues.push('ซิงก์วันลาครั้งล่าสุดล้มเหลว');
  if (sync.sourceCount > 0 && !syncedOn) issues.push('ยังไม่เคยซิงก์วันลา');
  else if (syncedOn && syncedOn < needThrough) issues.push(`ซิงก์วันลาล่าสุด ${syncedOn} ยังไม่ถึง ${needThrough}`);
  const unmapped = sync.unmappedPeople ?? 0;
  if (unmapped > 0) {
    // HR returned far fewer codes than people: the token most likely sees only its owner's leave.
    const fewCodes = sync.hrEmployeeCodes != null && sync.hrEmployeeCodes < unmapped;
    issues.push(
      fewCodes
        ? `พนักงาน ${unmapped} คนยังไม่จับคู่รหัส HR แต่แหล่ง HR ส่งวันลามาเพียง ${sync.hrEmployeeCodes} รหัส — token อาจเห็นเฉพาะวันลาของเจ้าของ ต้องใช้ token ระดับองค์กรก่อนจึงจะจับคู่ได้`
        : `พนักงาน ${unmapped} คนยังไม่จับคู่รหัส HR วันลาของคนกลุ่มนี้จะไม่ถูกหัก`,
    );
  }
  if (sync.holidaysInYear === 0) issues.push(`ยังไม่มีวันหยุดบริษัทของปี ${(bounds?.startOn ?? today).slice(0, 4)}`);
  if (issues.length > 0) {
    return {
      ...base,
      status: 'WARN',
      summary: issues.join(' · '),
      detail: 'ซิงก์วันลาและวันหยุดที่หน้า「เชื่อมต่อ & ซิงก์ → เชื่อมต่อข้อมูล HR」และจับคู่รหัสพนักงานให้ครบก่อนล็อกคะแนน มิฉะนั้นโควตาของคนที่ลาจะไม่ถูกหัก',
    };
  }
  return {
    ...base,
    status: 'PASS',
    summary: `ซิงก์วันลาล่าสุด ${syncedOn} · จับคู่รหัส HR ครบ · วันลาในงวด ${periodLeaveCount} รายการ`,
    detail: `โควตาสุทธิของพนักงานทั้ง ${peopleCount} คนหักวันลาและวันหยุดถึง ${needThrough} แล้ว`,
  };
}

/** Working hours in a day, the unit the hand-off SLA limits are written in. */
const SLA_HOURS_PER_DAY = 8;

export type StageAgingStage = 'inProgress' | 'review' | 'qa' | 'blocked';

/** Stage an open ticket is in now; null for the backlog, which nobody is working on or waiting for. */
function currentStage(ticket: Ticket): StageAgingStage | null {
  if (ticket.closed) return null;
  const status = workflowStatusOf(ticket);
  if (status === 'Code Review') return 'review';
  if (status === 'Ready for QA' || status === 'In QA') return 'qa';
  return status === 'In Progress' || status === 'Reopened' ? 'inProgress' : null;
}

function openLogsByTicket(stageLogs: readonly TicketStageLog[]): Map<string, TicketStageLog[]> {
  const byTicket = new Map<string, TicketStageLog[]>();
  for (const log of stageLogs) {
    if (log.exitedAt) continue;
    const list = byTicket.get(log.ticketId);
    if (list) list.push(log);
    else byTicket.set(log.ticketId, [log]);
  }
  return byTicket;
}

const isBlockerLog = (log: TicketStageLog) => Boolean(log.blockerFlag && log.blockerFlag !== 'NONE');

/**
 * Day the ticket entered the status it is in, or null when nobody recorded it. QA counts from the
 * day the ticket reached QA and work in progress from its start date; a move made in myTask leaves
 * a stage log, the only record for code review and returned work. Never derived from the estimate:
 * MD says how big a ticket is, not how long it has waited.
 */
function stageSince(ticket: Ticket, openLogs: readonly TicketStageLog[] = []): string | null {
  const status = workflowStatusOf(ticket);
  const entered = openLogs.filter((log) => log.toStatus === status && !isBlockerLog(log)).at(-1)?.enteredAt;
  const logged = entered ? bangkokDate(entered) : null;
  if (status === 'Ready for QA' || status === 'In QA') return ticket.readyForQaAt?.slice(0, 10) || logged;
  if (status === 'In Progress') return logged ?? (ticket.actualStartOn?.slice(0, 10) || null);
  return logged;
}

function calendarDaysSince(since: string | null, today: string): number | null {
  if (!since) return null;
  const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000);
  return Number.isNaN(days) ? null : Math.max(0, days);
}

function medianDays(values: readonly (number | null)[]): number | null {
  const days = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  return days.length > 0 ? days[Math.floor(days.length / 2)]! : null;
}

/** How long the QA queue has waited, in calendar days since each ticket reached QA. */
export function qaWaitDays(
  queue: readonly Ticket[],
  today = todayInBangkok(),
): { qaWaitMedianDays: number; qaWaitOldestDays: number } {
  const days = queue.map((t) => calendarDaysSince(t.readyForQaAt?.slice(0, 10) || null, today));
  return {
    qaWaitMedianDays: medianDays(days) ?? 0,
    qaWaitOldestDays: days.reduce<number>((max, d) => Math.max(max, d ?? 0), 0),
  };
}

/** Computes Handoff & SLA Report (Screen 21) */
export function computeHandoffSlaSummary(
  tickets: readonly Ticket[],
  stageLogs: readonly TicketStageLog[] = [],
  people: readonly Person[] = [],
  today = todayInBangkok(),
): HandoffSlaReport {
  const personMap = new Map(people.map((p) => [p.id, p]));

  const inReview = tickets.filter((t) => workflowStatusOf(t) === 'Code Review');
  const inQa = tickets.filter((t) => workflowStatusOf(t) === 'Ready for QA' || workflowStatusOf(t) === 'In QA');
  const blocked = tickets.filter((t) => !t.closed && isBlockedTicket(t));
  const reopenedWaiting = tickets.filter((t) => !t.closed && workflowStatusOf(t) === 'Reopened');

  // Compute ticket rows
  const ticketRows: HandoffTicketRow[] = [];
  const openLogs = openLogsByTicket(stageLogs);

  for (const t of tickets) {
    if (t.closed) continue;
    const status = workflowStatusOf(t);
    const isReview = status === 'Code Review';
    const isReadyQa = status === 'Ready for QA';
    const isInQa = status === 'In QA';
    const isBlk = isBlockedTicket(t);

    // Show in handoff list if review, qa, blocked, or open
    if (!isReview && !isReadyQa && !isInQa && !isBlk && status !== 'In Progress') continue;

    const since = stageSince(t, openLogs.get(t.id));
    const waitDays = calendarDaysSince(since, today);
    const slaHours = isReview ? 12 : isReadyQa ? 8 : isInQa ? 18 : 6;
    // A month back always holds more working days than any limit, so older tickets need no longer count.
    const countFrom = (waitDays ?? 0) > 30 ? shiftDay(today, -30) : since;
    const isOverSla = countFrom !== null && (workingDaysBetween(countFrom, today) ?? 0) * SLA_HOURS_PER_DAY > slaHours;

    const ownerPerson = personMap.get(t.assigneeId);
    const reviewerPerson = t.reviewerId ? personMap.get(t.reviewerId) : null;
    const qaPerson = t.qaAssigneeId ? personMap.get(t.qaAssigneeId) : null;

    const reviewerOrQa = isReview
      ? (reviewerPerson?.nickname ?? 'ทีม Review')
      : (qaPerson?.nickname ?? 'ทีม QA');

    ticketRows.push({
      ticketId: t.id,
      title: t.title || t.note || t.module,
      status: t.workflowStatus ?? 'In Progress',
      owner: ownerPerson ? `${ownerPerson.nickname} (${ownerPerson.role || ownerPerson.track})` : 'ไม่ระบุ',
      ownerTrack: ownerPerson?.track ?? t.track,
      reviewerOrQa,
      waitDays,
      slaHours,
      isOverSla,
      blockerFlag: isBlk ? (t.varianceCode === 'ENV' ? 'ENV' : 'BLK') : undefined,
      // Undated: nothing proves it is late, but whoever holds the review can still be asked.
      canPing: isOverSla || isBlk || (waitDays === null && status !== 'In Progress'),
    });
  }

  const kpis: HandoffKpis = {
    waitingReviewCount: inReview.length,
    waitingReviewOverdue: ticketRows.filter((r) => r.status === 'Code Review' && r.isOverSla).length,
    waitingReviewUndated: ticketRows.filter((r) => r.status === 'Code Review' && r.waitDays === null).length,
    waitingQaCount: inQa.length,
    waitingQaOverdue: ticketRows.filter((r) => (r.status === 'Ready for QA' || r.status === 'In QA') && r.isOverSla).length,
    waitingQaUndated: ticketRows.filter((r) => (r.status === 'Ready for QA' || r.status === 'In QA') && r.waitDays === null).length,
    blockedCount: blocked.length,
    blockedInfraCount: ticketRows.filter((r) => r.blockerFlag === 'ENV').length,
    reopenedWaitingCount: reopenedWaiting.length,
    stageWaitMedianDays: medianDays(ticketRows.map((r) => r.waitDays)),
    stageWaitUndated: ticketRows.filter((r) => r.waitDays === null).length,
    ...qaWaitDays(inQa.filter((t) => !t.closed), today),
  };

  const stageAging = deriveStageAging(tickets, stageLogs, people, today);
  const blockerMatrix = deriveBlockerMatrix(tickets, people);

  return {
    kpis,
    stageAging,
    blockerMatrix,
    tickets: ticketRows.sort((a, b) => (b.isOverSla ? 1 : 0) - (a.isOverSla ? 1 : 0) || (b.waitDays ?? -1) - (a.waitDays ?? -1)),
  };
}

interface StageWait {
  ticket: Ticket;
  track: string;
  stage: StageAgingStage;
  days: number | null;
}

/** Every open ticket in the stage it is in now, plus a «blocked» entry for those waiting on another team. */
function stageWaits(
  tickets: readonly Ticket[],
  stageLogs: readonly TicketStageLog[],
  people: readonly Person[],
  today: string,
): StageWait[] {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const openLogs = openLogsByTicket(stageLogs);
  const waits: StageWait[] = [];
  for (const ticket of tickets) {
    const stage = currentStage(ticket);
    if (!stage) continue;
    const track = trackDisplayLabel(personMap.get(ticket.assigneeId)?.track ?? ticket.track);
    const logs = openLogs.get(ticket.id);
    waits.push({ ticket, track, stage, days: calendarDaysSince(stageSince(ticket, logs), today) });
    if (isBlockedTicket(ticket)) {
      const blockedAt = logs?.filter(isBlockerLog).at(-1)?.enteredAt;
      waits.push({ ticket, track, stage: 'blocked', days: calendarDaysSince(blockedAt ? bangkokDate(blockedAt) : null, today) });
    }
  }
  return waits;
}

export function deriveStageAging(
  tickets: readonly Ticket[],
  stageLogs: readonly TicketStageLog[],
  people: readonly Person[],
  today = todayInBangkok(),
): StageAgingTrackPoint[] {
  const byTrack = new Map<string, StageWait[]>();
  for (const wait of stageWaits(tickets, stageLogs, people, today)) {
    const list = byTrack.get(wait.track);
    if (list) list.push(wait);
    else byTrack.set(wait.track, [wait]);
  }
  return [...byTrack]
    .map(([track, waits]) => {
      const median = (stage: StageAgingStage) => medianDays(waits.filter((w) => w.stage === stage).map((w) => w.days));
      return {
        track,
        inProgressDays: median('inProgress'),
        reviewDays: median('review'),
        qaDays: median('qa'),
        blockedDays: median('blocked'),
        undated: waits.filter((w) => w.stage !== 'blocked' && w.days === null).length,
      };
    })
    .sort((a, b) => a.track.localeCompare(b.track, 'th'));
}

/** Tickets behind one bar (track × stage), longest wait first and undated ones last. */
export function stageAgingTickets(
  tickets: readonly Ticket[],
  stageLogs: readonly TicketStageLog[],
  people: readonly Person[],
  track: string,
  stage: StageAgingStage,
  today = todayInBangkok(),
): { ticket: Ticket; days: number | null }[] {
  return stageWaits(tickets, stageLogs, people, today)
    .filter((w) => w.track === track && w.stage === stage)
    .map(({ ticket, days }) => ({ ticket, days }))
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1) || a.ticket.id.localeCompare(b.ticket.id));
}

/** ติด Blocker จริง — นิยามเดียวใช้ทั้ง KPI, แถวตาราง และแผงงานขวางข้ามทีม */
export function isBlockedTicket(ticket: Ticket): boolean {
  return ticket.blocker || ticket.varianceCode === 'BLK' || ticket.varianceCode === 'ENV';
}

/**
 * แผงงานขวางข้ามทีม — นับเฉพาะใบที่ยังเปิดและกำลังรอจริง: ติด Blocker หรือถูกตีกลับ (สถานะ Reopened)
 * ใบที่ปิดแล้ว หรือเคยตีกลับแต่ส่งกลับเข้า QA แล้ว ไม่ได้รอใคร จึงไม่นับ
 * (เดิม fallback ไปใบปิดแล้วเมื่อไม่มีใบเปิด ทำให้แผงขึ้น「กำลังรอ 3 ใบ」ขณะ KPI Blocker เป็น 0)
 */
export function deriveBlockerMatrix(tickets: readonly Ticket[], people: readonly Person[]): BlockerMatrixItem[] {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const groups = new Map<string, BlockerMatrixItem>();

  for (const ticket of tickets) {
    if (ticket.closed) continue;
    const isBlocked = isBlockedTicket(ticket);
    const isReopenedWaiting = !isBlocked && workflowStatusOf(ticket) === 'Reopened';
    if (!isBlocked && !isReopenedWaiting) continue;

    const owner = personMap.get(ticket.assigneeId);
    const waitingTeam = trackDisplayLabel(owner?.track ?? ticket.track);
    const blockingTeam =
      ticket.varianceCode === 'ENV' ? 'INFRA' : ticket.varianceCode === 'BLK' ? 'Implement' : isReopenedWaiting ? 'Implement' : 'QA';
    const key = `${waitingTeam}->${blockingTeam}-${isReopenedWaiting ? 'REOPEN' : ticket.varianceCode}`;
    const existing = groups.get(key);
    if (existing) {
      existing.ticketCount += 1;
      existing.ticketIds.push(ticket.id);
      continue;
    }
    groups.set(key, {
      id: key.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      description:
        ticket.varianceCode === 'ENV'
          ? `${waitingTeam} รอแก้ ENV จาก ${blockingTeam}`
          : ticket.varianceCode === 'BLK'
            ? `${waitingTeam} ติดบล็อกจาก ${blockingTeam}`
            : isReopenedWaiting
              ? `QA รอ Dev แก้ Bug Reopened`
              : `${waitingTeam} รอ ${blockingTeam}`,
      waitingTeam,
      blockingTeam,
      ticketCount: 1,
      ticketIds: [ticket.id],
      canPing: true,
    });
  }

  return [...groups.values()].sort((a, b) => b.ticketCount - a.ticketCount);
}

/** Computes Quality & Defect Audit (Screen 22) */
export function computeQualityAuditSummary(
  tickets: readonly Ticket[],
  people: readonly Person[] = [],
): QualityAuditReport {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const closed = tickets.filter((t) => t.closed);
  const totalClosed = closed.length;
  const denom = Math.max(1, totalClosed);

  const cleanFirstTime = closed.filter((t) => t.reopenCount === 0);
  const reopenedTickets = closed.filter((t) => t.reopenCount > 0);
  const bugEscapes = closed.filter((t) => t.isBugEscape || t.workCategory === 'BugProduction');

  const dodChecklist: DodAuditRow[] = tickets
    .filter((t) => {
      const status = workflowStatusOf(t);
      return status === 'Ready for QA' || status === 'In QA' || status === 'Code Review' || (status === 'In Progress' && !t.closed);
    })
    .map((t) => {
      const dev = personMap.get(t.assigneeId)?.nickname ?? 'ทีม Dev';
      const qa = t.qaAssigneeId ? (personMap.get(t.qaAssigneeId)?.nickname ?? 'ทีม QA') : 'ยังไม่ระบุ QA';
      const hasMr = Boolean(t.mrLink?.trim());
      const mr = hasMr ? t.mrLink!.trim() : '';
      const unitPass = Boolean(t.dodChecklist?.unitTest ?? t.dodPassed);
      const stagPass = Boolean(t.dodChecklist?.stagingVerified ?? t.dodPassed);
      const isComplete = unitPass && stagPass && hasMr;
      return {
        ticketId: t.id,
        title: t.title || t.note || t.module,
        devName: dev,
        qaName: qa,
        mrLink: mr || 'ยังไม่มี MR',
        unitTestLabel: unitPass ? 'ผ่าน' : 'ยังไม่ระบุ',
        unitTestPassed: unitPass,
        stagingVerified: stagPass,
        ciStatusLabel: hasMr ? (unitPass ? 'CI พร้อมตรวจ' : 'รอ CI / ไม่ระบุ') : 'ยังไม่มี MR',
        ciPassed: hasMr ? unitPass : null,
        dodStatus: isComplete ? 'สมบูรณ์ 100%' : 'หลักฐานไม่ครบ',
        isComplete,
        qaReadinessStars: opinionStarsOrNull(t.qaReadinessStars),
      };
    });

  const dodTotal = dodChecklist.length;
  const dodCompleteCount = dodChecklist.filter((r) => r.isComplete).length;

  // Percentages to one decimal, like every other rate in the app (80.2%, not 80.19%).
  const pct1 = (count: number, total: number) => Math.round((count / total) * 1000) / 10;
  const kpis: QualityKpis = {
    firstTimeRightPct: totalClosed > 0 ? pct1(cleanFirstTime.length, denom) : 0,
    reopenRatePct: totalClosed > 0 ? pct1(reopenedTickets.length, denom) : 0,
    reopenCount: reopenedTickets.length,
    reopenOpenCount: tickets.filter((t) => !t.closed && t.reopenCount > 0).length,
    totalClosed,
    bugEscapePct: totalClosed > 0 ? pct1(bugEscapes.length, denom) : 0,
    bugEscapeCount: bugEscapes.length,
    dodEvidencePct: dodTotal > 0 ? pct1(dodCompleteCount, dodTotal) : 100,
    dodMissingCount: dodTotal - dodCompleteCount,
  };

  const reopenEscapes: ReopenEscapeRow[] = tickets
    .filter((t) => t.reopenCount > 0 || t.isBugEscape)
    .map((t) => ({
      ticketId: t.id,
      title: t.title || t.note || t.module,
      assignee: personMap.get(t.assigneeId)?.nickname ?? 'ไม่ระบุ',
      type: t.type,
      reopenCount: t.reopenCount,
      bugCause: t.bugCause?.trim() || UNKNOWN_REOPEN_CAUSE,
      isBugEscape: Boolean(t.isBugEscape),
      notes: t.note || 'ตรวจพบบั๊กหลุด/ตีกลับระหว่างรอบการทดสอบ',
    }));

  return { kpis, dodChecklist, reopenEscapes };
}

export interface ReopenCausePoint {
  cause: string;
  count: number;
  cumCount: number;
  cumPct: number;
}

export interface ReopenCausePareto {
  /** Recorded causes only, most frequent first. */
  points: ReopenCausePoint[];
  /** Reopens with a recorded cause. */
  total: number;
  recordedTickets: number;
  totalTickets: number;
  /** Causes it takes to reach 80% of `total`. */
  vitalFewCount: number;
  insight: string;
}

/** Pareto over the causes testers recorded. Tickets without one are counted in the text, not drawn as a cause. */
export function reopenCausePareto(rows: readonly ReopenEscapeRow[]): ReopenCausePareto {
  const recorded = rows.filter((row) => row.bugCause !== UNKNOWN_REOPEN_CAUSE);
  const counts = new Map<string, number>();
  for (const row of recorded) {
    counts.set(row.bugCause, (counts.get(row.bugCause) ?? 0) + (row.reopenCount || 1));
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  let cumCount = 0;
  const points = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([cause, count]) => {
      cumCount += count;
      return { cause, count, cumCount, cumPct: Math.round((cumCount / total) * 100) };
    });
  const vitalFewCount = points.findIndex((p) => p.cumCount >= total * 0.8) + 1;
  const n = (value: number) => value.toLocaleString('th-TH');
  let insight = 'ยังไม่มีใบที่ถูกตีกลับหรือหลุดขึ้นระบบจริงในช่วงที่เลือก';
  if (rows.length > 0 && recorded.length === 0) {
    insight = `มีใบที่ถูกตีกลับ ${n(rows.length)} ใบ แต่ยังไม่มีใบไหนระบุสาเหตุ จึงยังบอกไม่ได้ว่าควรแก้เรื่องไหนก่อน · ให้ผู้ทดสอบเลือกช่อง Root cause (Tester) ในใบงานตอนตีกลับ`;
  } else if (recorded.length > 0) {
    const names = points.slice(0, vitalFewCount).map((p) => `“${p.cause}”`).join(', ');
    insight = `${vitalFewCount} สาเหตุแรก (${names}) รวมกันเป็น ${points[vitalFewCount - 1]!.cumPct}% ของการตีกลับที่ระบุสาเหตุ · ระบุแล้ว ${n(recorded.length)} จาก ${n(rows.length)} ใบ`;
  }
  return { points, total, recordedTickets: recorded.length, totalTickets: rows.length, vitalFewCount, insight };
}

/** Computes 3-Way Time Audit (Screen 23) */
export function computeThreeWayTimeAudit(
  tickets: readonly Ticket[],
  people: readonly Person[] = [],
): ThreeWayTimeReport {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const rows: ThreeWayTimeRow[] = [];

  let missingTimeCount = 0;
  let ghostProgressCount = 0;
  let overrunCount = 0;
  const hasGitData = hasMrData(tickets);

  for (const t of tickets) {
    const est = t.estimateMd || 0;
    const opActual = t.actualMd;
    // Derive GitLab span from actual start -> delivery/close when MR exists; otherwise 0
    const startIso = t.actualStartOn;
    const endIso = t.devDeliveredOn ?? t.closedOn ?? t.dueOn;
    let gitlabSpan = 0;
    if (t.mrLink?.trim()) {
      if (startIso && endIso) {
        const s = Date.parse(`${String(startIso).slice(0, 10)}T00:00:00Z`);
        const e = Date.parse(`${String(endIso).slice(0, 10)}T00:00:00Z`);
        if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
          gitlabSpan = roundMd(Math.max(0.25, ((e - s) / 86_400_000 + 1) * 0.75));
        } else {
          gitlabSpan = opActual;
        }
      } else {
        gitlabSpan = opActual;
      }
    }

    const ratio = est > 0 ? roundMd(opActual / est) : 0;

    let anomalyType: ThreeWayTimeRow['anomalyType'] = 'NONE';
    let anomalyLabel = 'ปกติ';

    if (t.closed && opActual === 0) {
      anomalyType = 'MISSING_TIME';
      anomalyLabel = 'ลืมกรอกเวลา!';
      missingTimeCount++;
    } else if (hasGitData && t.workflowStatus === 'In Progress' && !t.mrLink?.trim()) {
      anomalyType = 'GHOST_PROGRESS';
      anomalyLabel = 'ไม่มีโค้ดใน Git';
      ghostProgressCount++;
    } else if (opActual > 0 && gitlabSpan > 0 && Math.abs(opActual - gitlabSpan) / opActual > 0.5) {
      anomalyType = 'TIME_MISMATCH';
      anomalyLabel = 'เวลา OP vs Git ต่างกันเกิน 50%';
    } else if (est > 0 && ratio > 1.5) {
      anomalyType = 'OUTLIER';
      anomalyLabel = `Outlier สูง (${ratio}x)`;
      overrunCount++;
    }

    rows.push({
      ticketId: t.id,
      title: t.title || t.note || t.module,
      assignee: personMap.get(t.assigneeId)?.nickname ?? 'ไม่ระบุ',
      size: t.size,
      estimateMd: est,
      openProjectActualMd: opActual,
      gitlabSpanMd: gitlabSpan,
      ratio,
      anomalyType,
      anomalyLabel,
      isAnomaly: anomalyType !== 'NONE',
    });
  }

  return {
    totalTickets: tickets.length,
    hasGitData,
    missingTimeCount,
    ghostProgressCount,
    overrunCount,
    rows: rows.sort((a, b) => (b.isAnomaly ? 1 : 0) - (a.isAnomaly ? 1 : 0)),
  };
}

/** What an approved dispute asks to change on the ticket. */
export interface DisputeChange {
  requestedFlag: VarianceCode;
  requestedReopenOverride?: number;
}

/**
 * The ticket as it will be stored once the dispute is approved — the same edit the server's
 * resolve endpoint writes (flag, reopen count, BLK clears the blocker).
 */
export function applyDisputeApproval(ticket: Ticket, change: DisputeChange): Ticket {
  const reopenCount =
    change.requestedReopenOverride ??
    (change.requestedFlag === 'REQ' || change.requestedFlag === 'BLK' ? 0 : ticket.reopenCount);
  return {
    ...ticket,
    varianceCode: change.requestedFlag,
    reopenCount,
    blocker: change.requestedFlag === 'BLK' ? false : ticket.blocker,
  };
}

export interface DisputeApprovalProjection {
  /** null while the ticket is still open — open tickets have no score yet. */
  ticketScoreBefore: number | null;
  ticketScoreAfter: number | null;
  ticketScoreDiff: number | null;
  personIndexBefore: number;
  personIndexAfter: number;
  personIndexDiff: number;
}

export interface DisputeScoreDisplay {
  before: number | null;
  after: number | null;
  /** `live` = คำนวณใหม่ด้วยสูตรจริงตอนนี้ · `filed` = ค่าที่บันทึกตอนยื่นคำขอ */
  source: 'live' | 'filed';
}

/**
 * คะแนนก่อน → หลังของคำขอทบทวน — แหล่งเดียวสำหรับทั้งตารางและแผงรายละเอียด
 * คำขอที่ยังรอพิจารณาใช้ค่าที่คำนวณใหม่ (ถ้าคำนวณได้) ที่เหลือใช้ค่าที่บันทึกตอนยื่น
 */
export function disputeScoreDisplay(
  dispute: Pick<TicketDispute, 'status' | 'scoreBefore' | 'scoreProjected'>,
  projection: DisputeApprovalProjection | null,
): DisputeScoreDisplay {
  if (dispute.status === 'PENDING' && projection) {
    return { before: projection.ticketScoreBefore, after: projection.ticketScoreAfter, source: 'live' };
  }
  return { before: dispute.scoreBefore, after: dispute.scoreProjected, source: 'filed' };
}

export function formatDisputeScore(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(+value) ? 'ยังไม่มีคะแนน' : (+value).toFixed(1);
}

/**
 * Ticket score and the person's development index now vs. after approving the dispute.
 * Runs scoreTicket / scorePerson with the caller's weights and rubric options, so the numbers
 * are the formula's own output for the tickets passed in (no separate estimate).
 */
export function projectDisputeApproval(
  ticket: Ticket,
  person: Person,
  tickets: readonly Ticket[],
  change: DisputeChange,
  weights: TrackWeights = DEFAULT_TRACK_WEIGHTS,
  options?: ScoreTicketOptions,
): DisputeApprovalProjection {
  const approved = applyDisputeApproval(ticket, change);
  const before = scoreTicket(ticket, options).total;
  const after = scoreTicket(approved, options).total;
  const withTicket = tickets.some((t) => t.id === ticket.id) ? tickets : [...tickets, ticket];
  const projectedTickets = withTicket.map((t) => (t.id === ticket.id ? approved : t));
  const indexBefore = roundMd(scorePerson(person, withTicket, weights, options).developmentIndex);
  const indexAfter = roundMd(scorePerson(person, projectedTickets, weights, options).developmentIndex);
  return {
    ticketScoreBefore: before,
    ticketScoreAfter: after,
    ticketScoreDiff: before === null || after === null ? null : roundMd(after - before),
    personIndexBefore: indexBefore,
    personIndexAfter: indexAfter,
    personIndexDiff: roundMd(indexAfter - indexBefore),
  };
}

/** Simulates score impact for Ticket Disputes (Screen 24) */
export function simulateDisputeImpact(
  ticket: Ticket,
  person: Person,
  allTickets: readonly Ticket[],
  requestedFlag: Ticket['varianceCode'],
  reopenOverride?: number,
  options?: ScoreTicketOptions,
): DisputePreviewResult {
  const currentTicketScore = scoreTicket(ticket).total ?? 0;
  const currentPersonScore = scorePerson(person, allTickets, undefined, options).developmentIndex;

  // Clone ticket with requested changes
  const projectedTicket = applyDisputeApproval(ticket, {
    requestedFlag,
    requestedReopenOverride: reopenOverride,
  });

  const projectedTicketScore = scoreTicket(projectedTicket).total ?? 100;

  // Replace ticket in collection
  const projectedTickets = allTickets.map((t) => (t.id === ticket.id ? projectedTicket : t));
  const projectedPersonScore = scorePerson(person, projectedTickets, undefined, options).developmentIndex;

  return {
    scoreBefore: currentTicketScore,
    scoreProjected: projectedTicketScore,
    scoreDiff: roundMd(projectedTicketScore - currentTicketScore),
    personIndexBefore: currentPersonScore,
    personIndexProjected: projectedPersonScore,
    personIndexDiff: roundMd(projectedPersonScore - currentPersonScore),
  };
}

/** What keeps a period from being locked: failed gates and pending score reviews (stage 2 only warns). */
export function freezeBlockers(report: PreflightReport): string[] {
  return report.checks
    .filter((check) => check.status === 'FAIL' || (check.stage === 2 && check.status !== 'PASS'))
    .map((check) => check.summary);
}

/** Pre-flight Readiness & Freeze Gate (Screen 25) */
export function runPreflightChecklist(
  people: readonly Person[],
  tickets: readonly Ticket[],
  disputes: readonly TicketDispute[] = [],
  leaves: readonly EmployeeLeave[] = [],
  options: PreflightOptions = {},
): PreflightReport {
  const weights = options.weights ?? DEFAULT_TRACK_WEIGHTS;
  // Same leave rows as the freeze, so each person's plan quota matches what gets stored.
  const scoreOptions = { ...options.scoreOptions, leaves };
  const bounds = options.period ? periodBounds(options.period.type, options.period.key) : null;
  const previousKey = options.period ? previousPeriodKey(options.period.type, options.period.key) : null;
  // Period mode: only tickets closed in the period are frozen, so every gate looks at that set.
  const scoped = bounds ? ticketsClosedInPeriod(tickets, bounds) : tickets;
  const scopedIds = new Set(scoped.map((t) => t.id));
  const knownIds = new Set(tickets.map((t) => t.id));
  const pendingDisputes = disputes.filter(
    (d) =>
      d.status === 'PENDING' &&
      // A dispute on a ticket we cannot see still blocks — safer than freezing past it.
      (!bounds || scopedIds.has(d.ticketId) || !knownIds.has(d.ticketId)),
  );
  const scopedLeaves = bounds
    ? leaves.filter((l) => l.leaveDate >= bounds.startOn && l.leaveDate < bounds.endOnExclusive)
    : leaves;
  const closedTicketsWithoutMd = scoped.filter((t) => t.closed && t.actualMd <= 0);
  const unassignedCount = bounds
    ? scoped.filter((t) => !t.assigneeId?.trim()).length
    : tickets.filter((t) => !t.closed && !t.assigneeId?.trim()).length;
  const syncedTicketsCount = scoped.filter((t) => t.source === 'openproject' || typeof t.opId === 'number').length;
  const periodPrefix = options.period ? `งวด ${options.period.key}: ` : '';

  const checks: PreflightCheckItem[] = [
    {
      stage: 1,
      name: 'การซิงก์ myProject & ความครบถ้วนใบงาน',
      status: scoped.length > 0 && unassignedCount === 0 ? 'PASS' : scoped.length > 0 ? 'WARN' : 'FAIL',
      summary:
        scoped.length === 0
          ? bounds
            ? `${periodPrefix}ยังไม่มีใบงานที่ปิดในงวดนี้`
            : 'ยังไม่มีใบงานในระบบ'
          : unassignedCount > 0
            ? // The page shows the first number, so what needs fixing comes first.
              `${periodPrefix}${unassignedCount} ใบยังไม่ระบุผู้รับผิดชอบ จาก${bounds ? 'ใบที่ปิดในงวด' : 'ใบงานทั้งหมด'} ${scoped.length} ใบ (จาก myProject ${syncedTicketsCount} ใบ)`
            : bounds
              ? `${periodPrefix}ใบงานปิดในงวด ${scoped.length} ใบ (จาก myProject ${syncedTicketsCount} ใบ)`
              : `พบ ${tickets.length} ใบงาน (จาก myProject ${syncedTicketsCount} ใบ)`,
      detail:
        unassignedCount === 0
          ? bounds
            ? 'ใบงานที่ปิดในงวดมีผู้รับผิดชอบครบถ้วน'
            : 'ใบงานเปิดทั้งหมดมีผู้รับผิดชอบครบถ้วน'
          : 'แนะนำให้ตรวจสอบใบงานที่ยังไม่มีผู้รับผิดชอบก่อนล็อกคะแนน',
    },
    {
      stage: 2,
      name: 'คำขอทบทวนคะแนนที่ค้างอยู่ (Disputes)',
      status: pendingDisputes.length === 0 ? 'PASS' : 'WARN',
      summary: pendingDisputes.length === 0 ? 'ไม่มีคำขอค้างพิจารณา' : `มีคำขอทบทวนคะแนนรอพิจารณา ${pendingDisputes.length} รายการ`,
      detail: pendingDisputes.length === 0 ? 'คำขอทั้งหมดได้รับการพิจารณาแล้ว' : 'แนะนำให้หัวหน้าทีมหรือผู้ดูแลระบบพิจารณาคำขอใน /tickets/disputes ก่อนล็อกคะแนนรอบ',
    },
    {
      stage: 3,
      name: 'ใบงานปิดแล้วแต่ลืมลงเวลา (Missing MD)',
      status: closedTicketsWithoutMd.length === 0 ? 'PASS' : 'WARN',
      summary:
        closedTicketsWithoutMd.length === 0
          ? `${periodPrefix}ใบงานปิดทั้ง ${scoped.filter((t) => t.closed).length} ใบมีเวลาครบ`
          : `${periodPrefix}พบ ${closedTicketsWithoutMd.length} ใบงานที่ยังไม่ลงเวลา`,
      detail: closedTicketsWithoutMd.length === 0 ? 'ข้อมูล Actual MD ครบถ้วน 100%' : 'ควรระบุ Actual MD ให้ครบก่อนล็อกคะแนน',
    },
    leaveReadinessCheck(people.length, scopedLeaves.length, bounds, options.leaveSync, options.today ?? todayInBangkok()),
  ];

  const passCount = checks.filter((c) => c.status === 'PASS').length;
  const warnCount = checks.filter((c) => c.status === 'WARN').length;
  const failCount = checks.filter((c) => c.status === 'FAIL').length;
  const overallReadinessScore = Math.round((passCount / checks.length) * 100);
  const isReadyToFreeze = failCount === 0 && pendingDisputes.length === 0;
  const readiness: PreflightReadiness = !isReadyToFreeze ? 'blocked' : warnCount > 0 ? 'review' : 'ready';

  const previousBounds = options.period && previousKey ? periodBounds(options.period.type, previousKey) : null;
  const previousScoped = previousBounds ? ticketsClosedInPeriod(tickets, previousBounds) : null;
  // Same plan quota as the freeze (buildPeriodSnapshots): the weekly quota over the whole period.
  const currentOptions = bounds ? periodScoreOptions(bounds, scoreOptions) : scoreOptions;
  const previousOptions = previousBounds ? periodScoreOptions(previousBounds, scoreOptions) : scoreOptions;
  const currentIndex = indexTicketsByPerson(scoped);
  const previousIndex = previousScoped ? indexTicketsByPerson(previousScoped) : null;
  const previewDiffs: SnapshotPreviewDiffRow[] = people.map((p) => {
    const liveScore = scorePersonIndexed(p, currentIndex, weights, currentOptions);
    const curr = roundMd(liveScore.developmentIndex);
    // Period mode compares with the period before; without a period there is no earlier round, so the target stands in.
    const prev = previousIndex
      ? roundMd(scorePersonIndexed(p, previousIndex, weights, previousOptions).developmentIndex)
      : INDEX_TARGET;
    const diff = roundMd(curr - prev);
    const isTargetMet = curr >= INDEX_TARGET;
    const closedCount = (index: typeof currentIndex | null) => (index?.byPerson.get(p.id) ?? []).filter((t) => t.closed).length;
    const currentTickets = closedCount(currentIndex);
    return {
      personId: p.id,
      nickname: p.nickname,
      trackLabel: trackDisplayLabel(p.track),
      previousIndex: prev,
      currentIndex: curr,
      diff,
      previousTickets: closedCount(previousIndex),
      currentTickets,
      isTargetMet,
      statusLabel: currentTickets === 0 ? 'ไม่มีใบปิดในงวด' : isTargetMet ? 'ผ่านเกณฑ์' : 'ต่ำกว่าเป้า',
    };
  });

  return {
    overallReadinessScore,
    passCount,
    warnCount,
    failCount,
    readiness,
    isReadyToFreeze,
    checks,
    previewDiffs,
    ...(options.period && bounds && previousKey
      ? {
          period: {
            type: options.period.type,
            key: options.period.key,
            startOn: bounds.startOn,
            endOnExclusive: bounds.endOnExclusive,
            previousKey,
            ticketCount: scoped.length,
            closedWithoutMdCount: closedTicketsWithoutMd.length,
          },
        }
      : {}),
  };
}
