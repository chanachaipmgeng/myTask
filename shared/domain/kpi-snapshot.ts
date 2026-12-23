import { displayMonthLabel } from './date-display';
import { Person, Ticket, Track } from './models';
import {
  DEFAULT_TRACK_WEIGHTS,
  PersonScore,
  ScoreTicketOptions,
  TrackWeights,
  indexTicketsByPerson,
  scorePersonIndexed,
} from './scoring';

export type KpiPeriodType = 'month' | 'quarter';

export interface KpiPeriodBounds {
  /** Inclusive YYYY-MM-DD */
  startOn: string;
  /** Exclusive YYYY-MM-DD */
  endOnExclusive: string;
}

export interface KpiSnapshotRow {
  personId: string;
  nickname: string;
  track: Track;
  periodType: KpiPeriodType;
  periodKey: string;
  score: PersonScore;
  /** Score Ledger formula label (FORMULA_VERSION) used at capture - absent on legacy rows. */
  formulaVersion?: string | null;
  /** Rubric fingerprint used at capture - absent on legacy rows. */
  rubricVersion?: string | null;
}

const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const QUARTER_KEY = /^(\d{4})-Q([1-4])$/;

export function parsePeriodKey(periodType: KpiPeriodType, periodKey: string): void {
  if (periodType === 'month') {
    const match = MONTH_KEY.exec(periodKey);
    if (!match) {
      throw new Error(`periodKey เดือนต้องเป็น YYYY-MM ได้ ${periodKey}`);
    }
    const month = Number(match[2]);
    if (month < 1 || month > 12) {
      throw new Error(`เดือนไม่ถูกต้อง ${periodKey}`);
    }
    return;
  }
  if (!QUARTER_KEY.test(periodKey)) {
    throw new Error(`periodKey ไตรมาสต้องเป็น YYYY-Qn ได้ ${periodKey}`);
  }
}

/** False while tickets can still close inside the period, so a lock now would miss them. */
export function periodHasEnded(periodType: KpiPeriodType, periodKey: string, today: string): boolean {
  return today >= periodBounds(periodType, periodKey).endOnExclusive;
}

export function periodBounds(periodType: KpiPeriodType, periodKey: string): KpiPeriodBounds {
  parsePeriodKey(periodType, periodKey);
  if (periodType === 'month') {
    const [yearText, monthText] = periodKey.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const startOn = isoDate(year, month, 1);
    const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
    return { startOn, endOnExclusive: isoDate(next.year, next.month, 1) };
  }
  const match = QUARTER_KEY.exec(periodKey)!;
  const year = Number(match[1]);
  const quarter = Number(match[2]);
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 3;
  const end =
    endMonth > 12 ? { year: year + 1, month: endMonth - 12 } : { year, month: endMonth };
  return {
    startOn: isoDate(year, startMonth, 1),
    endOnExclusive: isoDate(end.year, end.month, 1),
  };
}

/** `asOf` is YYYY-MM-DD (or longer ISO). */
export function previousMonthKey(asOf: string): string {
  const { year, month } = partsFromDate(asOf);
  if (month === 1) {
    return `${year - 1}-12`;
  }
  return `${year}-${pad2(month - 1)}`;
}

/** `asOf` is YYYY-MM-DD (or longer ISO). */
export function previousQuarterKey(asOf: string): string {
  const { year, month } = partsFromDate(asOf);
  const quarter = Math.ceil(month / 3);
  if (quarter === 1) {
    return `${year - 1}-Q4`;
  }
  return `${year}-Q${quarter - 1}`;
}

export function shouldCapturePreviousQuarter(asOf: string): boolean {
  const { month } = partsFromDate(asOf);
  return month === 1 || month === 4 || month === 7 || month === 10;
}

export function ticketsClosedInPeriod(
  tickets: readonly Ticket[],
  bounds: KpiPeriodBounds,
): Ticket[] {
  return tickets.filter(
    (ticket) =>
      ticket.closed &&
      !!ticket.closedOn &&
      ticket.closedOn >= bounds.startOn &&
      ticket.closedOn < bounds.endOnExclusive,
  );
}

/**
 * Score options whose plan quota covers the whole period (inclusive last day).
 * With `asOf`, a period still running ends on that day, so the current month is not held to
 * a quota for days that have not happened yet.
 */
export function periodScoreOptions(
  bounds: KpiPeriodBounds,
  base?: ScoreTicketOptions,
  asOf?: string,
): ScoreTicketOptions {
  const lastDay = new Date(Date.parse(`${bounds.endOnExclusive}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const today = asOf?.slice(0, 10) ?? '';
  const toDate = today && today >= bounds.startOn && today < lastDay ? today : lastDay;
  return { ...base, period: { fromDate: bounds.startOn, toDate } };
}

/**
 * Options for scoring the tickets closed in one month (YYYY-MM) or quarter (YYYY-Qn) of a chart:
 * the plan quota covers that period up to `asOf`, less each person's leave in it.
 */
export function chartPeriodScoreOptions(
  periodKey: string,
  base: ScoreTicketOptions | undefined,
  asOf: string,
): ScoreTicketOptions {
  const type: KpiPeriodType = periodKey.includes('Q') ? 'quarter' : 'month';
  return periodScoreOptions(periodBounds(type, periodKey), base, asOf);
}

/**
 * Freeze PersonScore for each person using only tickets closed inside the period.
 * plannedMd is the person's weekly quota at capture time × the working weeks of the period.
 */
export function buildPeriodSnapshots(
  people: readonly Person[],
  tickets: readonly Ticket[],
  periodType: KpiPeriodType,
  periodKey: string,
  weights: TrackWeights = DEFAULT_TRACK_WEIGHTS,
  scoring?: { options?: ScoreTicketOptions; formulaVersion?: string; rubricVersion?: string },
): KpiSnapshotRow[] {
  const bounds = periodBounds(periodType, periodKey);
  const inPeriod = ticketsClosedInPeriod(tickets, bounds);
  const options = periodScoreOptions(bounds, scoring?.options);
  const index = indexTicketsByPerson(inPeriod);
  return people.map((person) => ({
    personId: person.id,
    nickname: person.nickname,
    track: person.track,
    periodType,
    periodKey,
    score: scorePersonIndexed(person, index, weights, options),
    ...(scoring?.formulaVersion ? { formulaVersion: scoring.formulaVersion } : {}),
    ...(scoring?.rubricVersion ? { rubricVersion: scoring.rubricVersion } : {}),
  }));
}

/** 'quarter' for keys like 2026-Q4, otherwise 'month' (2026-12). */
export function periodTypeOfKey(periodKey: string): KpiPeriodType {
  return QUARTER_KEY.test(periodKey.trim()) ? 'quarter' : 'month';
}

/** The month or quarter key just before `periodKey` (2026-01 → 2025-12, 2026-Q1 → 2025-Q4). */
export function previousPeriodKey(periodType: KpiPeriodType, periodKey: string): string {
  const { startOn } = periodBounds(periodType, periodKey);
  return periodType === 'month' ? previousMonthKey(startOn) : previousQuarterKey(startOn);
}

/** Quarter key that contains `asOf` (YYYY-MM-DD). */
export function quarterKeyOf(asOf: string): string {
  const { year, month } = partsFromDate(asOf);
  return `${year}-Q${Math.ceil(month / 3)}`;
}

export interface SnapshotPeriodOption {
  key: string;
  type: KpiPeriodType;
  label: string;
}

/**
 * Periods offered when freezing scores: the current month, the 6 months before it,
 * then the current and previous quarter. Keys use the same format the freeze API takes.
 */
export function snapshotPeriodOptions(asOf: string): SnapshotPeriodOption[] {
  const { year, month } = partsFromDate(asOf);
  const options: SnapshotPeriodOption[] = [];
  let key = `${year}-${pad2(month)}`;
  for (let i = 0; i < 7; i += 1) {
    options.push({
      key,
      type: 'month',
      label: `${displayMonthLabel(key)}${i === 0 ? ' (เดือนนี้)' : ''}`,
    });
    key = previousMonthKey(`${key}-01`);
  }
  const currentQuarter = quarterKeyOf(asOf);
  const previousQuarter = previousQuarterKey(asOf);
  options.push({ key: currentQuarter, type: 'quarter', label: `ไตรมาส ${currentQuarter} (ไตรมาสนี้)` });
  options.push({ key: previousQuarter, type: 'quarter', label: `ไตรมาส ${previousQuarter}` });
  return options;
}

function partsFromDate(asOf: string): { year: number; month: number } {
  const day = asOf.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) {
    throw new Error(`วันที่ต้องเป็น YYYY-MM-DD ได้ ${asOf}`);
  }
  return { year: Number(match[1]), month: Number(match[2]) };
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Short badge text for one preflight gate: "ผ่าน", "<n> รายการ" or "ต้องตรวจ".
 * The summary may start with "งวด 2026-12: ", so that prefix is skipped and the year
 * is not read as the count.
 */
export function preflightShortValue(status: string, summary: string): string {
  if (status === 'PASS') return 'ผ่าน';
  const count = summary.replace(/^งวด [^:]+:\s*/, '').match(/\d+/);
  return count ? `${count[0]} รายการ` : 'ต้องตรวจ';
}

/**
 * What locking a period does to closed tickets that have no logged time.
 * Must say the same as `scoreTicket`: no Actual MD gives full Accuracy for now, and counts as 0 MD.
 */
export function lockImpactHint(periodKey: string, closedWithoutMd: number): string {
  if (closedWithoutMd <= 0) {
    return `ใบปิดในงวด ${periodKey} มี Actual MD ครบ — ดัชนีด้านความแม่นคำนวณได้`;
  }
  return `ใบปิดในงวด ${periodKey} จำนวน ${closedWithoutMd.toLocaleString('th-TH')} ใบยังไม่ลงเวลา (Actual MD = 0) — ถ้าล็อกคะแนนงวดนี้ ใบกลุ่มนี้ได้คะแนนความแม่นเต็มไปก่อน แต่นับ MD เป็น 0 ดัชนีจึงไม่ตรงกับงานที่ทำจริง ควรลงเวลาให้ครบก่อนล็อก`;
}
