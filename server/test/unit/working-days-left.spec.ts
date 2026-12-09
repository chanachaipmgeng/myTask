import test from 'node:test';
import assert from 'node:assert/strict';
import { liveWorkingDaysLeft, ticketFromRow, type WorkItemRow } from '../../src/data/types';
import { workingDaysBetween } from '../../../shared/domain/workflow';
import type { Ticket } from '../../../shared/domain/models';

test('workingDaysBetween counts Mon-Fri and goes negative when overdue', () => {
  // 2026-12-09 is a Wednesday.
  assert.equal(workingDaysBetween('2026-12-09', '2026-12-11'), 2);
  assert.equal(workingDaysBetween('2026-12-09', '2026-12-14'), 3); // skips the weekend
  assert.equal(workingDaysBetween('2026-12-09', '2026-12-09'), 0);
  assert.equal(workingDaysBetween('2026-12-09', '2026-12-04'), -3); // Fri before → Mon, Tue, Wed
  assert.equal(workingDaysBetween('2026-12-09', null), null);
});

test('liveWorkingDaysLeft recomputes from dueOn instead of the value stored at sync', () => {
  const stored = { dueOn: '2026-12-04', workingDaysLeft: 2 };
  assert.equal(liveWorkingDaysLeft(stored, false, '2026-12-09'), -3);
  assert.equal(liveWorkingDaysLeft(stored, true, '2026-12-09'), null);
  assert.equal(liveWorkingDaysLeft({ dueOn: null, workingDaysLeft: 4 }, false, '2026-12-09'), 4);
  assert.equal(liveWorkingDaysLeft({ dueOn: '2026-12-04T00:00:00.000Z', workingDaysLeft: 2 }, false, '2026-12-09'), -3);
});

test('ticketFromRow no longer returns a stale workingDaysLeft for an overdue open ticket', () => {
  const row: WorkItemRow = {
    id: 'OP-1',
    source: 'openproject',
    op_id: 1,
    assignee_id: 'p1',
    closed: false,
    closed_on: null,
    data: { id: 'OP-1', dueOn: '2000-01-03', workingDaysLeft: 5 } as unknown as Ticket,
    synced_at: null,
    updated_at: new Date(),
  };
  const ticket = ticketFromRow(row);
  assert.ok((ticket.workingDaysLeft ?? 0) < 0, 'overdue ticket reads negative');
  assert.equal(ticketFromRow({ ...row, closed: true }).workingDaysLeft, null);
});
