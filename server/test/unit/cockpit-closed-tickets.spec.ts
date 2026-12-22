import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ticket } from '../../../shared/domain/models';
import type { Queryable } from '../../src/db/db.service';
import type { WorkItemRow } from '../../src/data/types';
import { listWorkItemsForWorkspace } from '../../src/data/work-items.repo';

function row(id: string, assigneeId: string, closed: boolean): WorkItemRow {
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

function recordingDb(rows: WorkItemRow[]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db: Queryable = {
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      calls.push({ sql, params });
      return rows as unknown as T[];
    },
  };
  return { db, calls };
}

// The options GET /api/cockpit/closed-tickets passes (governance.controller.ts).
const cockpitOpts = {
  mode: 'all' as const,
  activePeopleIds: ['a', 'b'],
  allowedAssigneeIds: ['a', 'b'],
  inactiveProjectKeys: ['OLD'],
  closedSince: '2026-01-01',
  closedOnly: true,
  excludeUnassigned: true,
  maxRows: 30_000,
};

test('cockpit closed list asks for closed rows of the requested people only', async () => {
  const { db, calls } = recordingDb([row('OP-1', 'a', true)]);
  const { tickets, truncated } = await listWorkItemsForWorkspace(db, cockpitOpts);

  assert.equal(calls.length, 1, 'no self slice without alwaysIncludeAssigneeId');
  const { sql, params } = calls[0];
  assert.match(sql, /AND closed = true/);
  assert.match(sql, /closed_on >= \$1::date/);
  // Unassigned rows would spend the row cap on tickets no person chart shows.
  assert.match(sql, /AND assignee_id = ANY\(\$3::text\[\]\)/);
  assert.doesNotMatch(sql, /assignee_id = ''/);
  assert.match(sql, /NOT \(COALESCE\(op_project,''\) = ANY\(\$4::text\[\]\)\)/);
  assert.deepEqual(params, ['2026-01-01', 365, ['a', 'b'], ['OLD'], 30_001]);
  assert.equal(truncated, false);
  assert.deepEqual(tickets.map((t) => t.id), ['OP-1']);
});

test('the bootstrap list still keeps unassigned rows and open work', async () => {
  const { db, calls } = recordingDb([]);
  await listWorkItemsForWorkspace(db, { ...cockpitOpts, closedOnly: false, excludeUnassigned: false });
  assert.match(calls[0].sql, /\(assignee_id = '' OR assignee_id = ANY\(\$3::text\[\]\)\)/);
  assert.doesNotMatch(calls[0].sql, /AND closed = true/);
});

test('one row past the cap marks the closed list truncated and is dropped', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => row(`OP-${i}`, 'a', true));
  const { db, calls } = recordingDb(rows);
  const { tickets, truncated } = await listWorkItemsForWorkspace(db, { ...cockpitOpts, maxRows: 100 });
  assert.equal(calls[0].params.at(-1), 101);
  assert.equal(truncated, true);
  assert.equal(tickets.length, 100);
});

test('nobody visible asks the database nothing', async () => {
  const { db, calls } = recordingDb([row('OP-1', 'a', true)]);
  const { tickets, truncated } = await listWorkItemsForWorkspace(db, { ...cockpitOpts, allowedAssigneeIds: [] });
  assert.equal(calls.length, 0);
  assert.deepEqual(tickets, []);
  assert.equal(truncated, false);
});
