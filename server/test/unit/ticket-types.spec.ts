import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ticket } from '../../../shared/domain/models';
import {
  TICKET_TYPE_OTHER,
  TICKET_TYPE_UNSET,
  ticketTypeBreakdown,
  ticketsOfTypeRow,
} from '../../../shared/domain/ticket-types';

const t = (id: string, opType: string | undefined, type: string, closed: boolean, estimateMd = 1): Ticket =>
  ({ id, opType, type, closed, estimateMd } as unknown as Ticket);

test('ticketTypeBreakdown counts open/closed per myProject type, sorted by total', () => {
  const tickets = [
    t('1', 'DEV-Bugs Fix', 'Bug-Fix', true, 0.5),
    t('2', 'DEV-Bugs Fix', 'Bug-Fix', false, 1),
    t('3', 'CS-Service Request', 'Ops', false),
    t('4', undefined, 'Feature', true),
  ];
  const rows = ticketTypeBreakdown(tickets, 'op');
  assert.deepEqual(
    rows.map((r) => [r.label, r.total, r.open, r.closed]),
    [
      ['DEV-Bugs Fix', 2, 1, 1],
      ['CS-Service Request', 1, 1, 0],
      [TICKET_TYPE_UNSET, 1, 0, 1],
    ],
  );
  assert.equal(rows[0].estimateMd, 1.5);
  assert.deepEqual(ticketTypeBreakdown(tickets, 'score').map((r) => r.label), ['Bug-Fix', 'Feature', 'Ops']);
});

test('ticketTypeBreakdown folds types past top into one other row, and drill matches its count', () => {
  const tickets = ['A', 'A', 'A', 'B', 'B', 'C', 'D', 'E'].map((k, i) => t(String(i), k, 'Ops', i % 2 === 0));
  const rows = ticketTypeBreakdown(tickets, 'op', 2);
  assert.deepEqual(rows.map((r) => r.label), ['A', 'B', TICKET_TYPE_OTHER]);
  const other = rows[2];
  assert.equal(other.total, 3);
  assert.equal(ticketsOfTypeRow(tickets, 'op', other).length, other.total);
  assert.equal(ticketsOfTypeRow(tickets, 'op', rows[0], 'open').length, rows[0].open);
  assert.equal(ticketsOfTypeRow(tickets, 'op', rows[0], 'closed').length, rows[0].closed);
  // one extra type is not worth an "other" row
  assert.equal(ticketTypeBreakdown(tickets.slice(0, 6), 'op', 2).length, 3);
});
