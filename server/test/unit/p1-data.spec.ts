import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Ticket } from '../../../shared/domain/models';
import { mergeTicketDelta } from '../../../shared/domain/ticket-delta';
import { SEED_TICKETS } from '../../../shared/seed';
import { parseDeltaSince } from '../../src/api/bootstrap.controller';

const [a, b, c] = SEED_TICKETS as unknown as [Ticket, Ticket, Ticket];

describe('P1 data - delta ticket loading', () => {
  it('replaces changed tickets in place, appends new ones and drops removed ids', () => {
    const current = [a, b];
    const changedB = { ...b, actualMd: b.actualMd + 1 };
    const merged = mergeTicketDelta(current, [changedB, c], [a.id]);
    assert.deepEqual(
      merged.map((t) => t.id),
      [b.id, c.id],
    );
    assert.equal(merged[0]!.actualMd, b.actualMd + 1);
    assert.equal(current[1]!.actualMd, b.actualMd, 'input array is not mutated');
  });

  it('keeps the list unchanged for an empty delta and ignores a row that is both changed and removed', () => {
    assert.deepEqual(mergeTicketDelta([a, b], [], []), [a, b]);
    assert.deepEqual(
      mergeTicketDelta([a], [c], [c.id]).map((t) => t.id),
      [a.id],
    );
  });

  it('accepts only recent, valid updatedSince values and subtracts a 5 second overlap', () => {
    const now = Date.parse('2026-12-01T10:00:00.000Z');
    assert.equal(parseDeltaSince(undefined, now), null);
    assert.equal(parseDeltaSince('not-a-date', now), null);
    assert.equal(parseDeltaSince('2026-11-29T10:00:00.000Z', now), null, 'older than a day');
    assert.equal(parseDeltaSince('2026-12-01T10:05:00.000Z', now), null, 'in the future');
    assert.equal(
      parseDeltaSince('2026-12-01T09:00:00.000Z', now)?.toISOString(),
      '2026-12-01T08:59:55.000Z',
    );
  });
});
