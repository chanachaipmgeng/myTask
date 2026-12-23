import { todayInBangkok } from './workflow';

export interface MonthValue {
  /** YYYY-MM */
  monthKey: string;
  value: number | null;
}

export interface FinishedMonthTrend {
  /** Change per month; null with fewer than two finished months that have a value. */
  slope: number | null;
  /** Finished months the line was fitted on. */
  months: number;
  /** The fitted line at every point given, the running month included; null when there is no slope. */
  line: (number | null)[];
}

/**
 * Least-squares trend over finished months. The month still running holds only part of its work,
 * so its value drops or jumps for no reason but the date: it is drawn, but never fitted.
 */
export function finishedMonthTrend(points: readonly MonthValue[], today = todayInBangkok()): FinishedMonthTrend {
  const thisMonth = today.slice(0, 7);
  const fitted = points.flatMap((p, x) => (p.value !== null && p.monthKey < thisMonth ? [{ x, y: p.value }] : []));
  if (fitted.length < 2) {
    return { slope: null, months: fitted.length, line: points.map(() => null) };
  }
  const meanX = fitted.reduce((sum, p) => sum + p.x, 0) / fitted.length;
  const meanY = fitted.reduce((sum, p) => sum + p.y, 0) / fitted.length;
  const num = fitted.reduce((sum, p) => sum + (p.x - meanX) * (p.y - meanY), 0);
  const den = fitted.reduce((sum, p) => sum + (p.x - meanX) ** 2, 0);
  const slope = num / den;
  return {
    slope,
    months: fitted.length,
    line: points.map((_, x) => Math.round((meanY + slope * (x - meanX)) * 10) / 10),
  };
}
