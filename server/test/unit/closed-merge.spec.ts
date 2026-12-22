import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ticket } from '../../../shared/domain/models';
import { mergeClosedTickets } from '../../../shared/domain/closed-window';

const t = (id: string, assigneeId: string, closedOn: string | null) =>
  ({ id, assigneeId, closed: closedOn !== null, closedOn }) as Ticket;

const remote = {
  people: new Set(['a', 'b']),
  windowStart: '2026-06-25',
  tickets: [t('R1', 'a', '2026-07-01'), t('L1', 'a', '2026-07-02'), t('X', 'other', '2026-07-03')],
};

test('server closed tickets fill in what the browser never loaded', () => {
  const merged = mergeClosedTickets([t('L1', 'a', '2026-07-02'), t('OPEN', 'b', null)], remote);
  assert.deepEqual(merged.map((x) => x.id), ['L1', 'OPEN', 'R1']);
});

test('a ticket reopened in the browser is not added back as closed', () => {
  const merged = mergeClosedTickets([t('R1', 'a', null)], remote);
  assert.equal(merged.filter((x) => x.id === 'R1').length, 1);
  assert.equal(merged.find((x) => x.id === 'R1')?.closed, false);
});

test('older closed tickets are dropped only for people the server list covers', () => {
  const merged = mergeClosedTickets([t('OLD-A', 'a', '2026-01-01'), t('OLD-Z', 'z', '2026-01-01')], remote);
  assert.ok(!merged.some((x) => x.id === 'OLD-A'));
  assert.ok(merged.some((x) => x.id === 'OLD-Z'));
});
