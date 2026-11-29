import { KpiPeriodType, KpiSnapshotRow, buildPeriodSnapshots } from '../../../shared/domain/kpi-snapshot';
import { DEFAULT_TRACK_WEIGHTS } from '../../../shared/domain/scoring';
import { SEED_PEOPLE, SEED_TICKETS } from './seed';

/**
 * รอบเดียวกับ scripts/seed-full-data.ts
 * ใช้แทนแถว kpi_snapshots เมื่อไม่ได้ต่อเซิร์ฟเวอร์ — สร้างครั้งเดียวแล้วอ่านซ้ำ
 * หน้า /reports ห้ามเรียกชุดนี้เมื่อ API ตอบแถวที่แช่แข็งได้
 */
export const SEED_FROZEN_PERIODS: readonly { periodType: KpiPeriodType; periodKey: string }[] = [
  { periodType: 'month', periodKey: '2025-08' },
  { periodType: 'month', periodKey: '2025-09' },
  { periodType: 'month', periodKey: '2025-10' },
  { periodType: 'month', periodKey: '2025-11' },
  { periodType: 'quarter', periodKey: '2025-Q3' },
];

let cache: KpiSnapshotRow[] | null = null;

function allRows(): KpiSnapshotRow[] {
  if (!cache) {
    cache = SEED_FROZEN_PERIODS.flatMap((period) =>
      buildPeriodSnapshots(
        SEED_PEOPLE,
        SEED_TICKETS,
        period.periodType,
        period.periodKey,
        DEFAULT_TRACK_WEIGHTS,
      ),
    );
  }
  return cache;
}

export function seedFrozenSnapshotRows(periodType: KpiPeriodType, periodKey: string): KpiSnapshotRow[] {
  return allRows().filter((row) => row.periodType === periodType && row.periodKey === periodKey);
}
