import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ticket } from '../../../shared/domain/models';
import { periodDelivery } from '../../../shared/domain/period-delivery';

const t = (id: string, assigneeId: string, closedOn: string | null, actualMd: number): Ticket =>
  ({ id, assigneeId, closed: !!closedOn, closedOn, actualMd, track: 'RND' }) as unknown as Ticket;

test('plan delivery compares MD closed in the period with the quota for the same working days', () => {
  const tickets = [
    t('old', 'a', '2026-01-05', 50), // before the period: not counted (planRawPct counted it)
    t('in1', 'a', '2026-12-01', 3),
    t('in2', 'a', '2026-12-08', 5),
    t('other', 'b', '2026-12-08', 9),
    t('open', 'a', null, 2),
  ];
  // Mon 2026-11-30 .. Fri 2026-12-11 = 10 working days = 2 weeks of a 4 MD quota.
  const d = periodDelivery('a', 4, tickets, { fromDate: '2026-11-30', toDate: '2026-12-11' }, '2026-12-20', new Set());
  assert.equal(d.workingDays, 10);
  assert.equal(d.quotaMd, 8);
  assert.equal(d.closedMd, 8);
  assert.equal(d.closedCount, 2);
  assert.equal(Math.round(d.pct ?? 0), 100);
  // The period ends at today, and no quota gives no percentage.
  assert.equal(periodDelivery('a', 4, tickets, { fromDate: '2026-12-14', toDate: '2026-12-31' }, '2026-12-15', new Set()).workingDays, 2);
  assert.equal(periodDelivery('a', 0, tickets, { fromDate: '2026-11-30', toDate: '2026-12-11' }, '2026-12-20', new Set()).pct, null);
});
