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

test('workingDaysBetween equals counting day by day, whichever way and however far', () => {
  const holidays = new Set(['2026-12-10', '2026-12-31', '2027-01-01', '2027-01-02', '2024-04-15', '2025-05-05']);
  const day = (offset: number) => new Date(Date.UTC(2026, 11, 24) + offset * 86_400_000).toISOString().slice(0, 10);
  const walk = (from: number, to: number): number => {
    const step = to >= from ? 1 : -1;
    let days = 0;
    for (let at = from; at !== to; ) {
      at += step;
      const weekday = new Date(`${day(at)}T00:00:00Z`).getUTCDay();
      if (weekday !== 0 && weekday !== 6 && !holidays.has(day(at))) days += step;
    }
    return days;
  };
  for (let from = -9; from <= 9; from++) {
    for (const span of [...Array(41).keys()].map((n) => n - 20).concat([-1200, -977, -365, 180, 366])) {
      assert.equal(workingDaysBetween(day(from), day(from + span), holidays), walk(from, from + span), `${day(from)} → ${day(from + span)}`);
    }
  }
});

test('workingDaysBetween does not look at every day of a long gap', () => {
  let lookups = 0;
  const holidays = new Set<string>(['2026-12-10']);
  const counting: ReadonlySet<string> = new Proxy(holidays, {
    get(target, key) {
      if (key === 'has') lookups++;
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  assert.equal(workingDaysBetween('2026-12-24', '2023-12-24', counting), -782);
  assert.ok(lookups < 20, `asked the calendar about ${lookups} days`);
});
