import test from 'node:test';
import assert from 'node:assert/strict';
import type { Person, Ticket } from '../../../shared/domain/models';
import { buildPeriodSnapshots } from '../../../shared/domain/kpi-snapshot';
import { indexTicketsByPerson, scorePerson, scorePersonIndexed } from '../../../shared/domain/scoring';
import { DEFAULT_RUBRICS } from '../../../shared/domain/rubrics';
import { scoreOptionsFromRubrics } from '../../../shared/domain/score-ledger';
import { syncHygieneStats } from '../../../shared/domain/sync-hygiene';
import type { AppConfig } from '../../src/config';
import { defaultSettings } from '../../src/data/settings.repo';
import type { Db } from '../../src/db/db.service';
import { KpiSnapshotService } from '../../src/kpi/kpi-snapshot.service';
import { PeopleScoresService } from '../../src/scoring/people-scores.service';

function ticket(id: string, patch: Partial<Ticket> = {}): Ticket {
  return {
    id,
    track: 'RD',
    type: 'Feature',
    module: 'Core',
    size: 'M',
    estimateMd: 1,
    actualMd: 1.2,
    weekOffset: 0,
    reviewRounds: 0,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed: true,
    dodPassed: true,
    inTimeBox: true,
    childTicketsSized: true,
    unplanned: false,
    assigneeId: 'a',
    closedOn: '2026-11-10',
    workingDaysLeft: null,
    note: '',
    ...patch,
  };
}

function person(id: string, track: Person['track'] = 'RD'): Person {
  return { id, nickname: id, fullName: id, track, level: 'Mid', plannedMd: 3, role: '', access: 'member' } as Person;
}

const people = [person('a'), person('b', 'QA'), person('c', 'Implement'), person('idle')];
const tickets = [
  ticket('T1', { closedOn: '2026-10-01' }),
  ticket('T2', { reviewers: ['b'], reopenCount: 1 }),
  ticket('T3', { assigneeId: 'c', qaAssigneeId: 'b', approvedBy: ['a'], closedOn: '2026-12-01', actualMd: 3 }),
  ticket('T4', {
    assigneeId: 'c',
    isSplitEffort: true,
    allocations: [
      { id: '1', ticketId: 'T4', userId: 'a', actualMd: 0.5 },
      { id: '2', ticketId: 'T4', userId: 'b', actualMd: 0.7 },
    ] as Ticket['allocations'],
  }),
  ticket('T5', { closed: false, closedOn: null, unplanned: true }),
  ticket('T6', { assigneeId: 'gone', reviewerId: 'c', closedOn: '2026-12-15' }),
  ticket('T7', { assigneeId: 'a', type: 'Spike', closed: false, closedOn: null }),
];

test('indexed scoring gives every person exactly the score of a full scan', () => {
  const leaves = [{ userId: 'a', leaveDate: '2026-11-05', deductMd: 1 }] as never;
  const periods = [undefined, { fromDate: '2026-11-01', toDate: '2026-12-31' }];
  const index = indexTicketsByPerson(tickets);
  for (const period of periods) {
    for (const p of people) {
      const options = { leaves, ...(period ? { period } : {}) };
      assert.deepEqual(scorePersonIndexed(p, index, undefined, options), scorePerson(p, tickets, undefined, options));
    }
  }
});

/** A Db whose tables are plain arrays; counts how often the ticket table is read. */
function fakeDb(state: { signature: string; tickets: Ticket[]; rowCount?: number }) {
  const reads = { tickets: 0, writes: 0 };
  const rows = () =>
    state.tickets.map((t) => ({
      id: t.id,
      source: 'openproject',
      op_id: null,
      assignee_id: t.assigneeId,
      closed: t.closed,
      closed_on: t.closedOn,
      data: t,
      synced_at: null,
      updated_at: '2026-12-01T00:00:00.000Z',
    }));
  const db = {
    pool: { query: async () => ({ rows: [] }) },
    async query(sql: string) {
      if (/^\s*SELECT \* FROM work_items/.test(sql)) {
        reads.tickets += 1;
        return rows();
      }
      if (/FROM people WHERE active = true ORDER/.test(sql)) {
        return people.map((p) => ({ ...p, full_name: p.id, role_title: '', planned_md: p.plannedMd }));
      }
      if (/count\(/.test(sql)) return [{ n: 0 }];
      if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) reads.writes += 1;
      return [];
    },
    async one(sql: string) {
      return /max\(updated_at\)/.test(sql) ? { sig: state.signature } : null;
    },
    async withAdvisoryLock(_key: number, work: () => Promise<unknown>) {
      return { acquired: true, result: await work() };
    },
    async audit() {
      /* not under test */
    },
  };
  return { db: db as unknown as Db, reads };
}

const config = { openproject: { teamStaging: 'rd' } } as unknown as AppConfig;

test('people scores are computed once for the same data, also when asked in parallel', async () => {
  const { db, reads } = fakeDb({ signature: 's1', tickets });
  const service = new PeopleScoresService(db, config);
  const [one, two] = await Promise.all([service.scores(people), service.scores(people)]);
  await service.scores(people);
  assert.equal(reads.tickets, 1);
  assert.equal(one, two);
  assert.equal(one.scores.size, people.length);
  assert.equal(one.truncated, false);
});

test('a ticket change or a changed quota recomputes the people scores', async () => {
  const state = { signature: 's1', tickets };
  const { db, reads } = fakeDb(state);
  const service = new PeopleScoresService(db, config);
  await service.scores(people);
  state.signature = 's2';
  await service.scores(people);
  assert.equal(reads.tickets, 2);
  await service.scores(people.map((p) => ({ ...p, plannedMd: 4 })));
  assert.equal(reads.tickets, 3);
});

test('more than 10,000 tickets in the window are all scored', async () => {
  const many = Array.from({ length: 10_050 }, (_, i) => ticket(`M${i}`));
  const { db } = fakeDb({ signature: 's', tickets: many });
  const result = await new PeopleScoresService(db, config).scores([person('a')]);
  assert.equal(result.truncated, false);
  assert.equal(result.scores.get('a')?.closedCount, 10_050);
});

test('the preflight covers the same tickets and indexes as the freeze and writes nothing', async () => {
  const { db, reads } = fakeDb({ signature: 's', tickets });
  const report = await new KpiSnapshotService(db, config).preflight('month', '2026-11', null);
  const frozen = buildPeriodSnapshots(people, tickets, 'month', '2026-11', defaultSettings().trackWeights, {
    options: scoreOptionsFromRubrics(Object.values(DEFAULT_RUBRICS)),
  });
  assert.equal(report.period?.ticketCount, 2);
  assert.equal(report.hygiene.total, 2);
  for (const row of frozen) {
    const shown = report.previewDiffs.find((d) => d.personId === row.personId);
    assert.ok(Math.abs((shown?.currentIndex ?? -1) - row.score.developmentIndex) < 0.006, row.personId);
  }
  assert.equal(reads.writes, 0);
});

test('a lead sees preview rows only for visible people, but whole-period counts', async () => {
  const { db } = fakeDb({ signature: 's', tickets });
  const report = await new KpiSnapshotService(db, config).preflight('month', '2026-11', new Set(['b']));
  assert.deepEqual(report.previewDiffs.map((d) => d.personId), ['b']);
  assert.equal(report.period?.ticketCount, 2);
});

test('sync hygiene counts tickets without estimate, due date or their own track', () => {
  const stats = syncHygieneStats([
    ticket('H1', { estimateMd: 0, dueOn: null, firstDueOn: null }),
    ticket('H2', { track: 'Implement', dueOn: '2026-12-01' }),
  ]);
  assert.deepEqual(stats, { total: 2, missingEstimate: 1, missingDue: 1, missingTrack: 1 });
});
