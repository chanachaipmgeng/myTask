import {
  ChartPoint,
  Level,
  Person,
  Size,
  Ticket,
  TicketType,
  Track,
  VarianceCode,
  WorkloadCategory,
} from './models';
import { RubricDefinition, SizingRubricParams, TicketScoringParams, getRubricOrDefault } from './rubrics';
import { workingDaysBetween } from './workflow';
import { leaveDaysInRange } from './leaves';
import type { EmployeeLeave } from './models';

export interface ScoreTicketOptions {
  rubrics?: Record<string, RubricDefinition>;
  blockedHours?: number;
  qaWaitHours?: number;
  hoursPerMd?: number;
  /**
   * Period the tickets cover (inclusive YYYY-MM-DD), for the plan quota of scorePerson.
   * Without it the period runs from the person's first closed ticket to the latest close in the data.
   */
  period?: { fromDate: string; toDate: string };
  /** Leave rows (any people); each person's leave inside the period comes off their plan quota. */
  leaves?: readonly Pick<EmployeeLeave, 'userId' | 'leaveDate' | 'deductMd'>[];
}

export const FOCUS_HOURS_PER_MD = 6;
export const INDEX_TARGET = 75;
/** Default on-time delivery target (%) used by the overview chart line and badges; admins can change it. */
export const DEFAULT_ON_TIME_TARGET_PCT = 90;
export const ON_TIME_TARGET_MIN_PCT = 50;
export const ON_TIME_TARGET_MAX_PCT = 100;

/** Whole percent in [50, 100]; anything else (missing, NaN, out of range) falls back to the default. */
export function normalizeOnTimeTargetPct(raw: unknown): number {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(value) || value < ON_TIME_TARGET_MIN_PCT || value > ON_TIME_TARGET_MAX_PCT) {
    return DEFAULT_ON_TIME_TARGET_PCT;
  }
  return Math.round(value);
}
export const UNPLANNED_TARGET = 0.25;
export const UNPLANNED_DENOMINATOR = 5;
export const SPIKE_RATIO_MIN = 0.15;
export const SPIKE_RATIO_MAX = 0.4;

export const WEEKLY_QUOTA: Record<Level, number> = {
  Senior: 3.5,
  Mid: 4,
  Junior: 3,
  FirstMonth: 2,
};

export interface TrackWeights {
  implement: { ticket: number; plan: number; accuracy: number; quality: number };
  research: { dod: number; spike: number; outcome: number; review: number };
}

export const DEFAULT_TRACK_WEIGHTS: TrackWeights = {
  implement: { ticket: 0.5, plan: 0.2, accuracy: 0.15, quality: 0.15 },
  research: { dod: 0.4, spike: 0.25, outcome: 0.2, review: 0.15 },
};

export const SIZE_POINTS: Record<Size, number> = {
  XS: 1,
  S: 2,
  M: 3,
  L: 5,
  XL: 8,
};

export const SIZE_STANDARD_MD: Record<Size, number> = {
  XS: 0.25,
  S: 0.5,
  M: 1,
  L: 2,
  XL: 3,
};

const WORKLOAD_CATEGORY: Record<TicketType, WorkloadCategory> = {
  Feature: 'Enhancement',
  CR: 'Customization',
  'Bug-Investigate': 'Bug',
  'Bug-Fix': 'Bug',
  Spike: 'Spike',
  Ops: 'Request',
  TechDebt: 'TechDebt',
};

const CATEGORY_ORDER: readonly WorkloadCategory[] = [
  'Bug',
  'Customization',
  'Enhancement',
  'Request',
  'Spike',
  'TechDebt',
];

const EXEMPT_VARIANCE: ReadonlySet<VarianceCode> = new Set(['REQ', 'BLK', 'ENV']);

export interface TicketScore {
  total: number | null;
  week: number;
  accuracy: number;
  review: number;
  reopen: number;
  ratio: number | null;
  accuracyInBand: boolean;
  exempt: boolean;
  spikeScore: number | null;
  points: number;
  category: WorkloadCategory;
  /** คะแนนเต็มของแต่ละแกนตามเกณฑ์ RUB-TICK-STD ที่ใช้คิด (ค่าเริ่ม 40/20/20/20) */
  max: TicketScoreWeights;
}

export interface TicketScoreWeights {
  week: number;
  accuracy: number;
  review: number;
  reopen: number;
  /** คะแนนที่หักเมื่อ reopen 1 ครั้ง */
  reopenPenalty: number;
}

export const DEFAULT_TICKET_SCORE_WEIGHTS: TicketScoreWeights = {
  week: 40,
  accuracy: 20,
  review: 20,
  reopen: 20,
  reopenPenalty: 10,
};

/** ตรวจน้ำหนัก 4 แกน: ไม่ติดลบ และรวมได้ 100 พอดี — คืนข้อความผิดพลาด หรือ null เมื่อถูกต้อง */
export function validateTicketScoringParams(params: Partial<TicketScoringParams> | null | undefined): string | null {
  const keys = ['ontime_weight', 'accuracy_weight', 'review_weight', 'reopen_weight'] as const;
  let sum = 0;
  for (const key of keys) {
    const value = Number(params?.[key]);
    if (!Number.isFinite(value) || value < 0) {
      return `${key} ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป`;
    }
    sum += value;
  }
  if (Math.abs(sum - 100) > 1e-6) {
    return `น้ำหนัก 4 แกนต้องรวมได้ 100 (ตอนนี้ ${Math.round(sum * 100) / 100})`;
  }
  const penalty = Number(params?.reopen_penalty);
  if (!Number.isFinite(penalty) || penalty < 0 || penalty > Number(params?.reopen_weight)) {
    return 'reopen_penalty ต้องอยู่ระหว่าง 0 ถึงน้ำหนัก reopen';
  }
  return null;
}

/**
 * น้ำหนักคะแนนใบงานจากเกณฑ์ RUB-TICK-STD — ใช้ค่าเริ่ม 40/20/20/20 เมื่อไม่มีเกณฑ์ ปิดใช้งาน
 * หรือค่าไม่ถูกต้อง (รวมไม่เท่า 100) เพื่อให้คะแนนเต็มยังเป็น 100 เสมอ
 */
export function ticketScoreWeights(rubrics?: Record<string, RubricDefinition>): TicketScoreWeights {
  const rubric = rubrics?.['RUB-TICK-STD'] as RubricDefinition<TicketScoringParams> | undefined;
  if (!rubric || rubric.is_active === false || validateTicketScoringParams(rubric.params) !== null) {
    return DEFAULT_TICKET_SCORE_WEIGHTS;
  }
  const p = rubric.params;
  return {
    week: Number(p.ontime_weight),
    accuracy: Number(p.accuracy_weight),
    review: Number(p.review_weight),
    reopen: Number(p.reopen_weight),
    reopenPenalty: Number(p.reopen_penalty),
  };
}

function half(points: number): number {
  return Math.round(points * 5) / 10;
}

export interface PersonScore {
  personId: string;
  closedCount: number;
  closedMd: number;
  plannedMd: number;
  planRawPct: number;
  planIndexPct: number;
  /**
   * Working weeks the plan quota covers after leave (plannedMd = weekly quota × planWeeks).
   * The period counts at least one week; leave can bring it down to one working day (0.2).
   */
  planWeeks: number;
  /** Leave days taken off the plan period (working days only, halves allowed). */
  planLeaveDays: number;
  weightedScore: number;
  accuracyShare: number;
  reworkRate: number;
  quality: number;
  unplannedMd: number;
  unplannedRatio: number;
  dodWeightedScore: number;
  spikeQuality: number;
  spikeMd: number;
  spikeRatio: number;
  spikeInBand: boolean;
  acceptedOutcomeMd: number;
  plannedOutcomeMd: number;
  outcomeRawPct: number;
  outcomeIndexPct: number;
  reviewReopenQuality: number;
  /** R&D only: what the index was made of. Missing on scores stored before f2026.12.4. */
  research?: ResearchParts;
  developmentIndex: number;
}

/** Weights behind one R&D index. A part the person had no work for is 0 and its share went to the others. */
export interface ResearchParts {
  dod: number;
  spike: number;
  outcome: number;
  review: number;
  /** No Feature or CR was closed, so the DoD part is the score of everything that was. */
  allClosed: boolean;
}

/** The ticket score that went into the index: Feature/CR that passed DoD for R&D, every closed ticket otherwise. */
export function indexTicketScore(score: PersonScore, research: boolean): number {
  return research && !score.research?.allClosed ? score.dodWeightedScore : score.weightedScore;
}

export function workloadCategory(type: TicketType): WorkloadCategory {
  return WORKLOAD_CATEGORY[type];
}

export function isExemptVariance(code: VarianceCode): boolean {
  return EXEMPT_VARIANCE.has(code);
}

export function isLegalSpikeTimeBox(estimateMd: number): boolean {
  const rounded = Math.round(estimateMd * 100) / 100;
  return rounded === 0.5 || rounded === 1;
}

function roundRatio(actualMd: number, estimateMd: number): number {
  return Math.round((actualMd / estimateMd) * 10000) / 10000;
}

/**
 * Tiered Tolerance Accuracy Band based on Ticket Size:
 * - XS (<= 0.25 MD) & S (<= 0.5 MD): Broader tolerance [0.5, 2.0] full points, [0.3, 2.5] partial points
 *   (small tasks have higher natural variance in time tracking).
 * - M (1.0 MD): Standard tolerance [0.8, 1.5] full points, [0.5, 2.0] partial points.
 * - L (2.0 MD) & XL (3.0+ MD): Tighter tolerance [0.85, 1.3] full points, [0.7, 1.6] partial points
 *   (larger tasks require stricter delivery discipline).
 */
export function accuracyBand(ratio: number, size?: Size, rubrics?: Record<string, RubricDefinition>): { points: number; inBand: boolean } {
  const band = accuracyBandTier(ratio, size, rubrics);
  const full = ticketScoreWeights(rubrics).accuracy;
  const points = band.tier === 'full' ? full : band.tier === 'partial' ? half(full) : 0;
  return { points, inBand: band.tier === 'full' };
}

function accuracyBandTier(
  ratio: number,
  size?: Size,
  rubrics?: Record<string, RubricDefinition>,
): { tier: 'full' | 'partial' | 'none' } {
  if (rubrics) {
    const rubricId =
      size === 'XS'
        ? 'RUB-SIZE-XS'
        : size === 'S'
          ? 'RUB-SIZE-S'
          : size === 'L'
            ? 'RUB-SIZE-L'
            : size === 'XL'
              ? 'RUB-SIZE-XL'
              : 'RUB-SIZE-M';
    try {
      const rubric = getRubricOrDefault<SizingRubricParams>(rubricId, rubrics);
      if (rubric.is_active !== false) {
        const minRatio = rubric.params.min_ratio ?? 0.8;
        const maxRatio = rubric.params.max_ratio ?? 1.5;
        const defaultFull =
          size === 'XS' || size === 'S'
            ? [0.5, 2.0]
            : size === 'L' || size === 'XL'
              ? [0.85, 1.3]
              : [0.8, 1.5];
        const defaultPartial =
          size === 'XS' || size === 'S'
            ? [0.3, 2.5]
            : size === 'L' || size === 'XL'
              ? [0.7, 1.6]
              : [0.5, 2.0];
        const matchesDefault = minRatio === defaultFull[0] && maxRatio === defaultFull[1];
        if (ratio >= minRatio && ratio <= maxRatio) {
          return { tier: 'full' };
        }
        const partialMin = matchesDefault ? defaultPartial[0] : Math.max(0, minRatio - 0.3);
        const partialMax = matchesDefault ? defaultPartial[1] : maxRatio + 0.5;
        if ((ratio >= partialMin && ratio < minRatio) || (ratio > maxRatio && ratio <= partialMax)) {
          return { tier: 'partial' };
        }
        return { tier: 'none' };
      }
    } catch {
      // Fall through to hardcoded bands when rubric id missing.
    }
  }

  if (size === 'XS' || size === 'S') {
    if (ratio >= 0.5 && ratio <= 2.0) {
      return { tier: 'full' };
    }
    if ((ratio >= 0.3 && ratio < 0.5) || (ratio > 2.0 && ratio <= 2.5)) {
      return { tier: 'partial' };
    }
    return { tier: 'none' };
  }

  if (size === 'L' || size === 'XL') {
    if (ratio >= 0.85 && ratio <= 1.3) {
      return { tier: 'full' };
    }
    if ((ratio >= 0.7 && ratio < 0.85) || (ratio > 1.3 && ratio <= 1.6)) {
      return { tier: 'partial' };
    }
    return { tier: 'none' };
  }

  // Default / M size
  if (ratio >= 0.8 && ratio <= 1.5) {
    return { tier: 'full' };
  }
  if ((ratio >= 0.5 && ratio < 0.8) || (ratio > 1.5 && ratio <= 2.0)) {
    return { tier: 'partial' };
  }
  return { tier: 'none' };
}

function weekPoints(weekOffset: number, w: TicketScoreWeights): number {
  if (weekOffset <= 0) {
    return w.week;
  }
  if (weekOffset === 1) {
    return half(w.week);
  }
  return 0;
}

function reviewPoints(reviewRounds: number, blocker: boolean, w: TicketScoreWeights): number {
  if (reviewRounds <= 2 && !blocker) {
    return w.review;
  }
  if (reviewRounds === 3) {
    return half(w.review);
  }
  return 0;
}

function reopenPoints(reopenCount: number, w: TicketScoreWeights): number {
  if (reopenCount <= 0) {
    return w.reopen;
  }
  if (reopenCount === 1) {
    return Math.max(0, w.reopen - w.reopenPenalty);
  }
  return 0;
}

export function scoreTicket(ticket: Ticket, options?: ScoreTicketOptions): TicketScore {
  const points = SIZE_POINTS[ticket.size];
  const category = workloadCategory(ticket.type);
  const exempt = isExemptVariance(ticket.varianceCode) || (ticket.pausedDays != null && ticket.pausedDays > 0 && ticket.isPaused === false);
  const spikeScore = spikeQualityScore(ticket);
  const max = ticketScoreWeights(options?.rubrics);

  if (!ticket.closed) {
    return {
      total: null,
      week: 0,
      accuracy: 0,
      review: 0,
      reopen: 0,
      ratio: null,
      accuracyInBand: false,
      exempt,
      spikeScore,
      points,
      category,
      max,
    };
  }

  let week = weekPoints(ticket.weekOffset, max);
  let ratio: number | null = null;
  let accuracy = 0;
  let accuracyInBand = false;

  // Net Actual MD: deduct paused days, blocked delays, and QA waiting time.
  const effectiveActualMd = calculateNetActualMd(
    ticket,
    options?.blockedHours ?? 0,
    options?.qaWaitHours ?? 0,
    options?.hoursPerMd ?? FOCUS_HOURS_PER_MD,
  );

  if (effectiveActualMd <= 0) {
    // Transition rule: exempt Accuracy when actual effort is not logged yet (0 MD)
    // unless someone logged actual time without any estimate (handled below).
    accuracy = max.accuracy;
    accuracyInBand = true;
    ratio = null;
  } else if (ticket.estimateMd <= 0) {
    accuracy = 0;
    ratio = null;
  } else {
    ratio = roundRatio(effectiveActualMd, ticket.estimateMd);
    const band = accuracyBand(ratio, ticket.size, options?.rubrics);
    accuracy = band.points;
    accuracyInBand = band.inBand;
  }

  if (exempt) {
    week = max.week;
    accuracy = max.accuracy;
  }

  const review = reviewPoints(ticket.reviewRounds, ticket.blocker, max);
  const reopen = reopenPoints(ticket.reopenCount, max);

  return {
    total: Math.round((week + accuracy + review + reopen) * 10) / 10,
    week,
    accuracy,
    review,
    reopen,
    ratio,
    accuracyInBand,
    exempt,
    spikeScore,
    points,
    category,
    max,
  };
}

/** 100 when a closed spike stays inside a 0.5 or 1 MD time-box and its children are sized. */
export function spikeQualityScore(ticket: Ticket): number | null {
  if (ticket.type !== 'Spike') {
    return null;
  }
  if (
    ticket.closed &&
    isLegalSpikeTimeBox(ticket.estimateMd) &&
    ticket.inTimeBox &&
    ticket.childTicketsSized
  ) {
    return 100;
  }
  return 0;
}

function closedTickets(tickets: readonly Ticket[]): Ticket[] {
  return tickets.filter((ticket) => ticket.closed);
}

function weighted(
  tickets: readonly Ticket[],
  include: (ticket: Ticket) => boolean,
  options?: ScoreTicketOptions,
): number {
  let weightedPoints = 0;
  let points = 0;
  for (const ticket of tickets) {
    if (!include(ticket)) {
      continue;
    }
    const score = scoreTicket(ticket, options);
    if (score.total === null) {
      continue;
    }
    weightedPoints += score.total * score.points;
    points += score.points;
  }
  return points === 0 ? 0 : weightedPoints / points;
}

function effortMd(ticket: Ticket): number {
  return ticket.closed ? ticket.actualMd : ticket.estimateMd;
}

/** True when the person earns MD from this closed ticket (own, split share, review or QA credit). */
function creditsPerson(ticket: Ticket, personId: string): boolean {
  return (
    ticket.assigneeId === personId ||
    (ticket.allocations ?? []).some((alloc) => alloc.userId === personId) ||
    ticket.reviewerId === personId ||
    (ticket.reviewers ?? []).includes(personId) ||
    (ticket.approvedBy ?? []).includes(personId) ||
    ticket.qaAssigneeId === personId
  );
}

function dayBefore(isoDay: string): string {
  const t = Date.parse(`${isoDay}T00:00:00Z`);
  return Number.isNaN(t) ? isoDay : new Date(t - 86_400_000).toISOString().slice(0, 10);
}

/**
 * Working weeks (5 working days, company holidays excluded) the plan quota covers: the given period,
 * else from the person's first closed ticket to the latest close in the data. The period counts at
 * least one week, so a single week of data scores as before; then the person's leave inside the
 * period comes off (Net Quota = Base × (5 − Leaves − Holidays) / 5), down to one working day.
 */
export function planPeriodWeeks(
  personId: string,
  tickets: readonly Ticket[],
  period?: { fromDate: string; toDate: string },
  leaves?: readonly Pick<EmployeeLeave, 'userId' | 'leaveDate' | 'deductMd'>[],
): { weeks: number; leaveDays: number } {
  let from = period?.fromDate ?? '';
  let to = period?.toDate ?? '';
  if (!from || !to) {
    let first = '';
    let last = '';
    for (const ticket of tickets) {
      const closedOn = ticket.closed ? (ticket.closedOn ?? '').slice(0, 10) : '';
      if (!closedOn) continue;
      if (closedOn > last) last = closedOn;
      if (creditsPerson(ticket, personId) && (!first || closedOn < first)) first = closedOn;
    }
    from = from || first;
    to = to || last;
  }
  if (!from || !to || from > to) {
    return { weeks: 1, leaveDays: 0 };
  }
  const days = Math.max(5, workingDaysBetween(dayBefore(from), to) ?? 0);
  const mine = (leaves ?? []).filter((leave) => leave.userId === personId);
  const leaveDays = mine.length ? leaveDaysInRange(mine, from, to) : 0;
  return { weeks: Math.max(1, days - leaveDays) / 5, leaveDays };
}

/** Tickets grouped by everyone they credit, so scoring many people does not rescan the whole list. */
export interface PersonTicketIndex {
  byPerson: ReadonlyMap<string, readonly Ticket[]>;
  /** Latest close (YYYY-MM-DD) among all tickets: the end of an open-ended plan period. */
  lastClosedOn: string;
}

export function indexTicketsByPerson(tickets: readonly Ticket[]): PersonTicketIndex {
  const byPerson = new Map<string, Ticket[]>();
  let lastClosedOn = '';
  for (const ticket of tickets) {
    const closedOn = ticket.closed ? (ticket.closedOn ?? '').slice(0, 10) : '';
    if (closedOn > lastClosedOn) lastClosedOn = closedOn;
    // Everyone creditsPerson() is true for.
    const credited = new Set([
      ticket.assigneeId,
      ticket.reviewerId,
      ticket.qaAssigneeId,
      ...(ticket.allocations ?? []).map((alloc) => alloc.userId),
      ...(ticket.reviewers ?? []),
      ...(ticket.approvedBy ?? []),
    ]);
    for (const id of credited) {
      if (!id) continue;
      const list = byPerson.get(id);
      if (list) list.push(ticket);
      else byPerson.set(id, [ticket]);
    }
  }
  return { byPerson, lastClosedOn };
}

/** Same result as `scorePerson` over the full ticket list the index was built from. */
export function scorePersonIndexed(
  person: Person,
  index: PersonTicketIndex,
  weights: TrackWeights = DEFAULT_TRACK_WEIGHTS,
  options?: ScoreTicketOptions,
): PersonScore {
  return scorePerson(person, index.byPerson.get(person.id) ?? [], weights, {
    ...options,
    period: {
      fromDate: options?.period?.fromDate ?? '',
      toDate: options?.period?.toDate || index.lastClosedOn,
    },
  });
}

export function scorePerson(
  person: Person,
  tickets: readonly Ticket[],
  weights: TrackWeights = DEFAULT_TRACK_WEIGHTS,
  options?: ScoreTicketOptions,
): PersonScore {
  const assigned = tickets.filter((ticket) => ticket.assigneeId === person.id && !ticket.isSplitEffort);
  const splitTickets = tickets.filter(
    (ticket) =>
      ticket.isSplitEffort &&
      (ticket.allocations ?? []).some((alloc) => alloc.userId === person.id),
  );
  const own = [...assigned, ...splitTickets.filter((t) => !assigned.some((a) => a.id === t.id))];
  const closed = closedTickets(own);
  const splitClosedMd = splitTickets
    .filter((t) => t.closed)
    .reduce((sum, ticket) => {
      const allocs = (ticket.allocations ?? []).filter((a) => a.userId === person.id);
      return sum + allocs.reduce((s, a) => s + (a.actualMd ?? 0), 0);
    }, 0);
  const assignedClosedMd = closed
    .filter((t) => !t.isSplitEffort)
    .reduce((sum, ticket) => sum + ticket.actualMd, 0);
  const peerReviewMd = tickets
    .filter(
      (ticket) =>
        ticket.closed &&
        ticket.assigneeId !== person.id &&
        (ticket.reviewerId === person.id ||
          (ticket.reviewers ?? []).includes(person.id) ||
          (ticket.approvedBy ?? []).includes(person.id)),
    )
    .reduce((sum, ticket) => sum + (ticket.peerReviewCreditMd ?? calculateReviewerCredit(ticket)), 0);
  const qaCreditMd = tickets
    .filter((ticket) => ticket.closed && ticket.qaAssigneeId === person.id && ticket.assigneeId !== person.id)
    .reduce((sum, ticket) => sum + calculateQaCredit(ticket), 0);
  const closedMd = roundMd(assignedClosedMd + splitClosedMd + peerReviewMd + qaCreditMd);
  // The weekly quota is spread over the same working weeks as the closed MD; comparing all-time MD
  // with one week's quota put almost everyone over 100%.
  const { weeks: planWeeks, leaveDays: planLeaveDays } = planPeriodWeeks(person.id, tickets, options?.period, options?.leaves);
  const plannedMd = roundMd(person.plannedMd * planWeeks);
  const planRawPct = plannedMd === 0 ? 0 : (closedMd / plannedMd) * 100;
  const planIndexPct = Math.min(planRawPct, 100);
  const weightedScore = weighted(closed, () => true, options);
  const inBand = closed.filter((ticket) => scoreTicket(ticket, options).accuracyInBand).length;
  const accuracyShare = closed.length === 0 ? 0 : inBand / closed.length;
  const reopened = closed.filter((ticket) => ticket.reopenCount > 0).length;
  const reworkRate = closed.length === 0 ? 0 : reopened / closed.length;
  const quality = closed.length === 0 ? 0 : 1 - reworkRate;
  const unplannedMd = own.reduce((sum, ticket) => {
    if (!ticket.unplanned) {
      return sum;
    }
    return sum + effortMd(ticket);
  }, 0);
  const unplannedRatio = unplannedMd / UNPLANNED_DENOMINATOR;
  const dodWeightedScore = weighted(
    closed,
    (ticket) => (ticket.type === 'Feature' || ticket.type === 'CR') && ticket.dodPassed,
    options,
  );
  const spikes = own.filter((ticket) => ticket.type === 'Spike');
  const spikeQuality =
    spikes.length === 0
      ? 0
      : spikes.reduce((sum, ticket) => sum + (spikeQualityScore(ticket) ?? 0), 0) / spikes.length;
  const spikeMd = spikes.reduce((sum, ticket) => sum + ticket.estimateMd, 0);
  const spikeRatio = plannedMd === 0 ? 0 : spikeMd / plannedMd;
  const spikeInBand = spikeRatio >= SPIKE_RATIO_MIN && spikeRatio <= SPIKE_RATIO_MAX;
  const outcomes = own.filter((ticket) => ticket.type === 'Feature' || ticket.type === 'CR');
  const plannedOutcomeMd = outcomes.reduce((sum, ticket) => sum + ticket.estimateMd, 0);
  const acceptedOutcomeMd = outcomes
    .filter((ticket) => ticket.closed && ticket.dodPassed)
    .reduce((sum, ticket) => sum + ticket.actualMd, 0);
  const outcomeRawPct = plannedOutcomeMd === 0 ? 0 : (acceptedOutcomeMd / plannedOutcomeMd) * 100;
  const outcomeIndexPct = Math.min(outcomeRawPct, 100);

  let reviewWeighted = 0;
  let reviewPointsTotal = 0;
  for (const ticket of closed) {
    const score = scoreTicket(ticket, options);
    const reviewMax = score.max.review + score.max.reopen;
    // เทียบเป็นสัดส่วนของคะแนนเต็มรีวิว+reopen (ค่าเริ่ม 40) เพื่อไม่ให้ดัชนีขยับตามน้ำหนักที่ปรับ
    const reviewShare = reviewMax > 0 ? (score.review + score.reopen) / reviewMax : 1;
    reviewWeighted += reviewShare * score.points;
    reviewPointsTotal += score.points;
  }
  const reviewReopenQuality =
    reviewPointsTotal === 0 ? 0 : (reviewWeighted / reviewPointsTotal) * 100;

  const implementIndex =
    weights.implement.ticket * weightedScore +
    weights.implement.plan * planIndexPct +
    weights.implement.accuracy * (accuracyShare * 100) +
    weights.implement.quality * (quality * 100);
  const research = researchParts(closed, spikes, weights.research);
  const researchIndex =
    closed.length === 0
      ? 0
      : research.dod * (research.allClosed ? weightedScore : dodWeightedScore) +
        research.spike * spikeQuality +
        research.outcome * outcomeIndexPct +
        research.review * reviewReopenQuality;

  // Track Formulas for 6 Core Tracks (return 0 when no closed work — never fabricate baseline scores)
  const qaIndex =
    closed.length === 0
      ? 0
      : 0.4 * weightedScore +
        0.25 * (accuracyShare * 100) +
        0.2 * (quality * 100) +
        0.15 * (dodWeightedScore > 0 ? dodWeightedScore : planIndexPct);

  const uxbaIndex =
    closed.length === 0
      ? 0
      : 0.4 * (accuracyShare * 100) +
        0.25 * weightedScore +
        0.2 * (quality * 100) +
        0.15 * planIndexPct;

  const supIndex =
    closed.length === 0
      ? 0
      : 0.45 * weightedScore +
        0.2 * planIndexPct +
        0.2 * (quality * 100) +
        0.15 * (accuracyShare * 100);

  const infraIndex =
    closed.length === 0
      ? 0
      : 0.4 * weightedScore +
        0.25 * (quality * 100) +
        0.2 * (accuracyShare * 100) +
        0.15 * planIndexPct;

  let developmentIndex = implementIndex;
  const isResearch = person.track === 'RD' || person.track === 'RND';
  if (isResearch) {
    developmentIndex = researchIndex;
  } else if (person.track === 'Implement' || person.track === 'IMP') {
    developmentIndex = implementIndex;
  } else if (person.track === 'QA') {
    developmentIndex = qaIndex;
  } else if (person.track === 'UXBA') {
    developmentIndex = uxbaIndex;
  } else if (person.track === 'SUP') {
    developmentIndex = supIndex;
  } else if (person.track === 'INFRA') {
    developmentIndex = infraIndex;
  }

  return {
    planWeeks,
    planLeaveDays,
    personId: person.id,
    closedCount: closed.length,
    closedMd,
    plannedMd,
    planRawPct,
    planIndexPct,
    weightedScore,
    accuracyShare,
    reworkRate,
    quality,
    unplannedMd,
    unplannedRatio,
    dodWeightedScore,
    spikeQuality,
    spikeMd,
    spikeRatio,
    spikeInBand,
    acceptedOutcomeMd,
    plannedOutcomeMd,
    outcomeRawPct,
    outcomeIndexPct,
    reviewReopenQuality,
    ...(isResearch ? { research } : {}),
    developmentIndex,
  };
}

/**
 * Which parts of the R&D index a person has work for. Scoring the missing ones as 0 kept everyone
 * without a Spike under the target, and people who only fixed bugs near 15.
 */
function researchParts(
  closed: readonly Ticket[],
  spikes: readonly Ticket[],
  weights: TrackWeights['research'],
): ResearchParts {
  const allClosed = closed.length > 0 && !closed.some((ticket) => ticket.type === 'Feature' || ticket.type === 'CR');
  const used = {
    dod: weights.dod,
    // Neither field filled in: nothing to judge the Spike by.
    spike: spikes.some((ticket) => ticket.inTimeBox || ticket.childTicketsSized) ? weights.spike : 0,
    outcome: allClosed ? 0 : weights.outcome,
    review: weights.review,
  };
  if (used.spike === weights.spike && used.outcome === weights.outcome) {
    return { ...used, allClosed };
  }
  const total = weights.dod + weights.spike + weights.outcome + weights.review;
  const left = used.dod + used.spike + used.outcome + used.review;
  const scale = left > 0 ? total / left : 0;
  return {
    dod: used.dod * scale,
    spike: used.spike * scale,
    outcome: used.outcome * scale,
    review: used.review * scale,
    allClosed,
  };
}

/** Calculates net weekly quota adjusted dynamically by leave days and public holidays. */
export function calculateNetWeeklyQuota(
  baseQuota: number,
  leaveDays: number = 0,
  publicHolidays: number = 0,
): number {
  const workingDays = Math.max(0, 5 - leaveDays - publicHolidays);
  return roundMd(baseQuota * (workingDays / 5));
}

/** Calculates 10-15% credit for code reviewer (Peer Review MD) awarded to seniors */
export function calculateReviewerCredit(ticket: Ticket, pct = 0.1): number {
  const effectivePct = Math.min(0.15, Math.max(0.1, pct));
  return roundMd(ticket.estimateMd * effectivePct);
}

/**
 * Calculates net Actual MD after deducting paused days, blocked delays, and QA waiting time.
 */
export function calculateNetActualMd(ticket: Ticket, blockedHours = 0, qaWaitHours = 0, hoursPerMd = 6): number {
  const safeHoursPerMd = hoursPerMd > 0 ? hoursPerMd : FOCUS_HOURS_PER_MD;
  const pausedMd = ticket.pausedDays || 0;
  const blockedMd = blockedHours > 0 ? blockedHours / safeHoursPerMd : 0;
  const qaWaitMd = qaWaitHours > 0 ? qaWaitHours / safeHoursPerMd : 0;
  const net = Math.max(0, ticket.actualMd - pausedMd - blockedMd - qaWaitMd);
  return roundMd(net);
}

/** Calculates QA execution credit (qaEstimatedMd or 15-20% of estimateMd) */
export function calculateQaCredit(ticket: Ticket): number {
  return ticket.qaEstimatedMd && ticket.qaEstimatedMd > 0
    ? ticket.qaEstimatedMd
    : roundMd(ticket.estimateMd * 0.15);
}

const ALL_TRACK_SIDES: readonly { code: string; label: string; matches: (t: Track) => boolean }[] = [
  { code: 'RND', label: 'R&D', matches: (t) => t === 'RD' || t === 'RND' },
  { code: 'IMP', label: 'Implement', matches: (t) => t === 'Implement' || t === 'IMP' },
  { code: 'QA', label: 'QA', matches: (t) => t === 'QA' },
  { code: 'UXBA', label: 'UX/BA', matches: (t) => t === 'UXBA' },
  { code: 'SUP', label: 'Support', matches: (t) => t === 'SUP' },
  { code: 'INFRA', label: 'Infra', matches: (t) => t === 'INFRA' },
];

export function sampleWorkloadPoints(tickets: readonly Ticket[], track: Track | 'All'): ChartPoint[] {
  const targetSide = track === 'All' ? null : ALL_TRACK_SIDES.find((s) => s.matches(track));
  const rows =
    track === 'All'
      ? tickets
      : targetSide
        ? tickets.filter((ticket) => targetSide.matches(ticket.track))
        : tickets.filter((ticket) => ticket.track === track);
  const points: ChartPoint[] = [];

  if (track === 'All') {
    for (const category of CATEGORY_ORDER) {
      for (const side of ALL_TRACK_SIDES) {
        const value = roundMd(
          rows
            .filter((ticket) => side.matches(ticket.track) && workloadCategory(ticket.type) === category)
            .reduce((sum, ticket) => sum + effortMd(ticket), 0),
        );
        if (value > 0) {
          const label = `${category} · ${side.label}`;
          points.push({ x: label, y: value, text: `${formatMd(value)} MD` });
        }
      }
    }
    return points;
  }

  for (const category of CATEGORY_ORDER) {
    const value = roundMd(
      rows
        .filter((ticket) => workloadCategory(ticket.type) === category)
        .reduce((sum, ticket) => sum + effortMd(ticket), 0),
    );
    if (value > 0) {
      points.push({ x: category, y: value, text: `${formatMd(value)} MD` });
    }
  }
  return points;
}

/** Tickets behind one `sampleWorkloadPoints` slice (matched by its label). */
export function sampleWorkloadTickets(tickets: readonly Ticket[], track: Track | 'All', label: string): Ticket[] {
  if (track === 'All') {
    for (const category of CATEGORY_ORDER) {
      for (const side of ALL_TRACK_SIDES) {
        if (`${category} · ${side.label}` === label) {
          return tickets.filter(
            (ticket) => side.matches(ticket.track) && workloadCategory(ticket.type) === category,
          );
        }
      }
    }
    return [];
  }
  const targetSide = ALL_TRACK_SIDES.find((s) => s.matches(track));
  const rows = targetSide
    ? tickets.filter((ticket) => targetSide.matches(ticket.track))
    : tickets.filter((ticket) => ticket.track === track);
  return rows.filter((ticket) => workloadCategory(ticket.type) === label);
}

export function roundMd(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatMd(value: number): string {
  const rounded = roundMd(value);
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function formatPercent(value: number, digits = 1): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Calculates total and percentage share of MD-DIRECT tickets in given ticket list.
 */
export function calculateMdMandateShare(tickets: readonly Ticket[]): {
  totalTickets: number;
  mdDirectCount: number;
  totalMd: number;
  mdDirectMd: number;
  mdDirectSharePct: number;
} {
  const mdTickets = tickets.filter((t) => t.isMdDirect);
  const totalMd = roundMd(tickets.reduce((sum, t) => sum + effortMd(t), 0));
  const mdDirectMd = roundMd(mdTickets.reduce((sum, t) => sum + effortMd(t), 0));
  const mdDirectSharePct = totalMd > 0 ? roundMd((mdDirectMd / totalMd) * 100) : 0;

  return {
    totalTickets: tickets.length,
    mdDirectCount: mdTickets.length,
    totalMd,
    mdDirectMd,
    mdDirectSharePct,
  };
}
