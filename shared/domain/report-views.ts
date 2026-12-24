import { KpiPeriodType } from './kpi-snapshot';
import { PersonScore, roundMd } from './scoring';

/**
 * รวมแถว KPI snapshot ที่แช่แข็งแล้วเท่านั้น
 * ไม่เรียก scorePerson และไม่อ่านใบงานปัจจุบัน
 */
export interface FrozenScoreRow {
  personId: string;
  nickname: string;
  teamId: string;
  teamName: string;
  score: PersonScore;
}

export interface FrozenTeamTotal {
  teamId: string;
  teamName: string;
  headcount: number;
  closedCount: number;
  closedMd: number;
  plannedMd: number;
  /** ค่าเฉลี่ยของ developmentIndex ที่แช่แข็งไว้ ถ่วงตามคน */
  meanDevelopmentIndex: number | null;
  meanPlanIndexPct: number | null;
  meanQuality: number | null;
}

export interface FrozenOrgOverview extends FrozenTeamTotal {
  teamCount: number;
  teams: FrozenTeamTotal[];
}

export type FrozenCompareKey =
  | 'headcount'
  | 'closedCount'
  | 'closedMd'
  | 'meanDevelopmentIndex'
  | 'meanPlanIndexPct'
  | 'meanQuality';

export interface FrozenRoundDelta {
  key: FrozenCompareKey;
  current: number | null;
  previous: number | null;
  delta: number | null;
}

export const FROZEN_COMPARE_KEYS: readonly FrozenCompareKey[] = [
  'headcount',
  'closedCount',
  'closedMd',
  'meanDevelopmentIndex',
  'meanPlanIndexPct',
  'meanQuality',
];

export interface FrozenPeriodRef {
  periodType: KpiPeriodType;
  periodKey: string;
}

export function frozenPeriodId(period: FrozenPeriodRef): string {
  return `${period.periodType}|${period.periodKey}`;
}

export function parseFrozenPeriodId(id: string): FrozenPeriodRef | null {
  const splitAt = id.indexOf('|');
  if (splitAt <= 0) return null;
  const periodType = id.slice(0, splitAt);
  const periodKey = id.slice(splitAt + 1);
  if ((periodType !== 'month' && periodType !== 'quarter') || !periodKey) return null;
  return { periodType, periodKey };
}

/** รอบก่อนหน้าชนิดเดียวกันที่มี periodKey น้อยกว่าปัจจุบัน และใกล้ที่สุด */
export function previousFrozenPeriod<T extends FrozenPeriodRef>(
  periods: readonly T[],
  current: FrozenPeriodRef,
): T | null {
  const earlier = periods
    .filter((period) => period.periodType === current.periodType && period.periodKey < current.periodKey)
    .sort((a, b) => (a.periodKey < b.periodKey ? 1 : a.periodKey > b.periodKey ? -1 : 0));
  return earlier[0] ?? null;
}

export function frozenClosedCount(rows: readonly { score: { closedCount?: number } }[]): number {
  return rows.reduce((sum, row) => sum + num(row.score?.closedCount), 0);
}

/**
 * One frozen person row for the reports pivot.
 * Average of `developmentIndex` is the person mean of that team and period.
 * Does not read live tickets or call `scorePerson`.
 */
export interface FrozenPivotFact {
  personId: string;
  teamId: string;
  teamName: string;
  periodType: KpiPeriodType;
  periodKey: string;
  periodLabel: string;
  closedMd: number;
  closedCount: number;
  developmentIndex: number;
}

export function frozenPivotFacts(
  rows: readonly FrozenScoreRow[],
  periodType: KpiPeriodType,
  periodKey: string,
  periodLabel: string,
): FrozenPivotFact[] {
  return rows.map((row) => ({
    personId: row.personId,
    teamId: row.teamId,
    teamName: row.teamName.trim() || row.teamId,
    periodType,
    periodKey,
    periodLabel,
    closedMd: num(row.score.closedMd),
    closedCount: num(row.score.closedCount),
    developmentIndex: num(row.score.developmentIndex),
  }));
}

/** Keep one period kind in the pivot columns. Months and quarters stay apart. */
export function frozenPivotFactsOfKind(
  facts: readonly FrozenPivotFact[],
  periodType: KpiPeriodType,
): FrozenPivotFact[] {
  return facts.filter((fact) => fact.periodType === periodType);
}

export function teamFrozenSummaries(rows: readonly FrozenScoreRow[]): FrozenTeamTotal[] {
  const groups = new Map<string, FrozenScoreRow[]>();
  const names = new Map<string, string>();
  for (const row of rows) {
    const teamId = row.teamId || 'unassigned';
    const list = groups.get(teamId);
    if (list) list.push(row);
    else groups.set(teamId, [row]);
    if (!names.has(teamId) && row.teamName.trim()) names.set(teamId, row.teamName.trim());
  }
  return [...groups.entries()]
    .map(([teamId, group]) => summarize(group, teamId, names.get(teamId) || teamId))
    .sort((a, b) => a.teamName.localeCompare(b.teamName, 'th'));
}

export function orgFrozenOverview(rows: readonly FrozenScoreRow[]): FrozenOrgOverview {
  const teams = teamFrozenSummaries(rows);
  return {
    ...summarize(rows, 'all', 'องค์กร'),
    teamCount: teams.length,
    teams,
  };
}

export function frozenScopeSummary(
  rows: readonly FrozenScoreRow[],
  teamId: string,
  teamName: string,
): FrozenTeamTotal {
  return summarize(rows, teamId || 'all', teamName || 'ทุกทีม');
}

export function compareFrozenRounds(
  current: FrozenTeamTotal,
  previous: FrozenTeamTotal | null,
): FrozenRoundDelta[] {
  return FROZEN_COMPARE_KEYS.map((key) => {
    const currentValue = current[key];
    const previousValue = previous ? previous[key] : null;
    return {
      key,
      current: currentValue,
      previous: previousValue,
      delta: deltaOf(currentValue, previousValue, key),
    };
  });
}

function summarize(rows: readonly FrozenScoreRow[], teamId: string, teamName: string): FrozenTeamTotal {
  let closedCount = 0;
  let closedMd = 0;
  let plannedMd = 0;
  let indexSum = 0;
  let planSum = 0;
  let qualitySum = 0;
  for (const row of rows) {
    closedCount += num(row.score.closedCount);
    closedMd += num(row.score.closedMd);
    plannedMd += num(row.score.plannedMd);
    indexSum += num(row.score.developmentIndex);
    planSum += num(row.score.planIndexPct);
    qualitySum += num(row.score.quality);
  }
  const count = rows.length;
  return {
    teamId,
    teamName,
    headcount: count,
    closedCount,
    closedMd: roundMd(closedMd),
    plannedMd: roundMd(plannedMd),
    meanDevelopmentIndex: count ? round1(indexSum / count) : null,
    meanPlanIndexPct: count ? round1(planSum / count) : null,
    meanQuality: count ? round1(qualitySum / count) : null,
  };
}

function deltaOf(current: number | null, previous: number | null, key: FrozenCompareKey): number | null {
  if (current == null || previous == null) return null;
  const raw = current - previous;
  if (key === 'closedMd') return roundMd(raw);
  if (key === 'headcount' || key === 'closedCount') return raw;
  return round1(raw);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
