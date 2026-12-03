import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ticket } from '../../../shared/domain/models';
import type { Queryable } from '../../src/db/db.service';
import type { WorkItemRow } from '../../src/data/types';
import { listWorkItemsForWorkspace } from '../../src/data/work-items.repo';

function makeWorkItemRow(id: string, assigneeId: string, closed: boolean): WorkItemRow {
  const data: Ticket = {
    id,
    track: 'RD',
    type: 'Feature',
    module: 'Core',
    size: 'M',
    estimateMd: 1,
    actualMd: 1,
    weekOffset: 0,
    reviewRounds: 0,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed,
    dodPassed: closed,
    inTimeBox: true,
    childTicketsSized: true,
    unplanned: false,
    assigneeId,
    closedOn: closed ? '2026-10-15' : null,
    workingDaysLeft: closed ? null : 2,
    note: '',
  };
  return {
    id,
    source: 'openproject',
    op_id: null,
    assignee_id: assigneeId,
    closed,
    closed_on: data.closedOn,
    data,
    synced_at: null,
    updated_at: '2026-12-01T00:00:00.000Z',
  };
}

test('listWorkItemsForWorkspace always merges and deduplicates self tickets when general slice hits maxRows', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const fakeDb: Queryable = {
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      calls.push({ sql, params });
      if (calls.length === 1) {
        // Simulate maxRows=100 truncation where only OP-1 (plus 100 others) returned, missing OP-SELF-2
        const rows = Array.from({ length: 101 }, (_, idx) =>
          makeWorkItemRow(idx === 0 ? 'OP-SELF-1' : `OP-OTHER-${idx}`, idx === 0 ? 'chanachai' : 'other', false),
        );
        return rows as unknown as T[];
      }
      return [
        makeWorkItemRow('OP-SELF-1', 'chanachai', false),
        makeWorkItemRow('OP-SELF-CLOSED-2026', 'chanachai', true),
      ] as unknown as T[];
    },
  };

  const result = await listWorkItemsForWorkspace(fakeDb, {
    mode: 'all',
    activePeopleIds: ['chanachai', 'other'],
    alwaysIncludeAssigneeId: 'chanachai',
    selfClosedWithinDays: 365,
    maxRows: 100,
  });

  assert.equal(calls.length, 2);
  assert.equal(result.truncated, true);
  assert.equal(result.tickets.length, 101);
  assert.ok(result.tickets.some((t) => t.id === 'OP-SELF-1'));
  assert.ok(result.tickets.some((t) => t.id === 'OP-SELF-CLOSED-2026'));
  assert.equal(result.tickets.filter((t) => t.id === 'OP-SELF-1').length, 1);
  assert.equal(calls[1]?.params[0], 'chanachai');
  assert.equal(calls[1]?.params[1], 365);
});
