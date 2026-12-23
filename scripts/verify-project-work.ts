import assert from 'node:assert/strict';
import { SEED_TICKETS } from '../shared/seed';
import { Ticket } from '../shared/domain/models';
import {
  buildProjectRollups,
  buildProjectSlate,
  nextDuePhrase,
  projectClosedWeekSeries,
  projectStageColumns,
} from '../shared/domain/project-work';

const today = '2026-11-28';
const base = SEED_TICKETS[0]!;

function ticket(patch: Partial<Ticket> & Pick<Ticket, 'id'>): Ticket {
  return {
    ...base,
    closed: false,
    workflowStatus: 'In Progress',
    assigneeId: 'watchara',
    actualStartOn: '2026-11-02',
    firstDueOn: '2026-12-10',
    dueOn: '2026-12-10',
    closedOn: null,
    actualMd: 1,
    ...patch,
  };
}

const emptySlate = buildProjectSlate([], today);
assert.equal(emptySlate.rows.length, 0);
assert.equal(emptySlate.weeks.length, 16);
assert.equal(emptySlate.dueSoonCount, 0);
assert.equal(Number.isFinite(emptySlate.todayPct), true);

const emptyWeeks = projectClosedWeekSeries([], today);
assert.equal(emptyWeeks.bars.length, 8);
assert.equal(emptyWeeks.empty, true);
assert.equal(emptyWeeks.bars.some((bar) => Number.isNaN(bar.effortMd)), false);
assert.equal(Number.isFinite(emptyWeeks.effortMd), true);
assert.equal(Number.isFinite(emptyWeeks.outsideEffortMd), true);

const sample = [
  ticket({ id: 'A1', opProject: 'alpha', closed: true, workflowStatus: 'Done', closedOn: '2026-11-20', actualMd: 2 }),
  ticket({ id: 'A2', opProject: 'alpha', closed: true, workflowStatus: 'Done', closedOn: '2026-10-01', actualMd: 1, firstDueOn: '2026-09-01', dueOn: '2026-09-01' }),
  ticket({ id: 'A3', opProject: 'alpha', workflowStatus: 'In Progress', firstDueOn: '2026-12-04', dueOn: '2026-12-20' }),
  ticket({ id: 'B1', opProject: 'beta', workflowStatus: 'Backlog', firstDueOn: '2026-11-20', dueOn: '2026-11-20' }),
  ticket({ id: 'C1', opProject: 'gamma', closed: true, workflowStatus: 'Done', closedOn: '2026-11-01', firstDueOn: '2026-11-01', dueOn: '2026-11-01' }),
  ticket({
    id: 'D1',
    opProject: 'delta',
    workflowStatus: 'In Progress',
    firstDueOn: '2026-11-01',
    dueOn: '2026-11-01',
  }),
];

const rollups = buildProjectRollups(sample, today);
const byKey = new Map(rollups.map((row) => [row.projectKey, row]));
const alpha = byKey.get('alpha');
assert.ok(alpha);
assert.equal(alpha.closed, 2);
assert.equal(alpha.total, 3);
assert.equal(alpha.closedPct, 67);
assert.equal(alpha.health, 'moving');
assert.equal(alpha.nextDueOn, '2026-12-04', 'closed tickets must not set the next due');
assert.equal(byKey.get('beta')?.health, 'overdue');
assert.equal(byKey.get('gamma')?.health, 'closed');
assert.equal(byKey.get('gamma')?.nextDueOn, null);
assert.equal(byKey.get('delta')?.health, 'overdue', 'an overdue open ticket outranks in-progress');
// The next due date is one that is still ahead; what is late is counted on its own.
assert.equal(byKey.get('delta')?.nextDueOn, null);
assert.equal(byKey.get('delta')?.overdue, 1);
assert.equal(alpha.overdue, 0);

const slate = buildProjectSlate(sample, today);
assert.equal(slate.rows.length, 4);
for (const row of slate.rows) {
  assert.equal(row.closedPct >= 0 && row.closedPct <= 100, true);
  if (row.barLeft != null && row.barWidth != null) {
    assert.equal(row.barLeft >= 0, true);
    assert.equal(row.barLeft + row.barWidth <= 100.01, true);
  }
}
assert.equal(slate.dueSoonCount >= 1, true);
assert.equal(nextDuePhrase(null, today), 'ไม่มีกำหนดส่งข้างหน้า');
assert.match(nextDuePhrase('2026-12-04', today), /อีก 6 วัน/);

const lanes = projectStageColumns(sample, 6);
assert.equal(lanes.length, 7);
assert.equal(lanes.find((lane) => lane.status === 'Backlog')?.label, 'งานรอเริ่ม');
assert.equal(lanes.reduce((sum, lane) => sum + lane.total, 0), sample.length);

const seeded = buildProjectSlate(SEED_TICKETS, today);
assert.equal(seeded.rows.length > 0, true);
assert.equal(seeded.rows.some((row) => Number.isNaN(row.closedPct)), false);
const openSeedBars = seeded.rows.filter((row) => row.open > 0 && row.barWidth != null);
assert.ok(openSeedBars.length > 0);
assert.ok(openSeedBars.every((row) => (row.barWidth ?? 0) >= 12), 'open projects stay readable when their dates fall outside the window');
const seededWeeks = projectClosedWeekSeries(SEED_TICKETS, today);
assert.equal(seededWeeks.bars.length, 8);
assert.equal(seededWeeks.bars.some((bar) => Number.isNaN(bar.effortMd)), false);

console.log(
  `project-work ok · seed rows ${seeded.rows.length} · due soon ${seeded.dueSoonCount} · week md ${seededWeeks.effortMd}`,
);
