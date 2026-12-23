import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { lateOpeningState } from '../../../shared/domain/late-opening';
import { Ticket } from '../../../shared/domain/models';
import { readConfig } from '../../src/config';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

interface Answer {
  ok: boolean;
  message?: string;
  ticket?: Ticket;
}

/** R&D did the work in February and only opened the ticket on 18 March, because nobody opened one for them. */
describe('e2e: tickets opened after the work was sent', () => {
  let api: ChildProcess | undefined;
  let op: FakeOpenProject;
  let db: Db;
  let sync: OpenProjectSyncService;
  const admin = new Client();
  const member = new Client();
  const INTERNAL = 'myHR Corporation - R&D Internal Development';

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    op = await startFakeOpenProject();
    const env = { OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test', OPENPROJECT_WRITEBACK: 'false' };
    api = await startApi(url, env);
    const config = readConfig({ DATABASE_URL: url, ...env });
    db = new Db(config);
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    await db.query(`UPDATE people SET openproject_user_id = 10, track = 'RND' WHERE id = 'nakarin'`);
    await db.query(`UPDATE people SET openproject_user_id = 12, track = 'RND' WHERE id = 'chanachai'`);
    await admin.login('chanachai');
    await member.login('nakarin');
    // 1: R&D opened it · 2: another team did · 3: the reviewer's own work, opened by another team · 4: an ordinary ticket
    add(1, { author: 10 });
    add(2, { author: 99 });
    add(3, { author: 99, assignee: 12 });
    add(4, { author: 10 }, { customField43: '2026-03-18', customField44: '2026-03-19' });
    const first = await sync.sync('manual', null, { full: true });
    assert.deepEqual([first.errors, first.added], [[], 4]);
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
    await op?.close();
  });

  const add = (id: number, who: { author: number; assignee?: number }, extra: Record<string, unknown> = {}) => {
    const base = fakeTicket(id, '2026-03-23T03:00:00Z', 'Closed');
    op.tickets.set(id, {
      ...base,
      dueDate: '2026-02-24',
      createdAt: '2026-03-18T03:00:00Z',
      customField43: '2026-02-03',
      customField44: '2026-02-20',
      customField185: '2026-02-24',
      ...extra,
      _links: {
        ...base._links,
        project: { href: '/api/v3/projects/7', title: INTERNAL },
        assignee: { href: `/api/v3/users/${who.assignee ?? 10}`, title: 'Dev' },
        author: { href: `/api/v3/users/${who.author}`, title: 'Opener' },
      },
    });
    op.activities.set(id, [
      { createdAt: '2026-03-19T03:00:00Z', details: [{ raw: 'Status changed from New to *Developed' }] },
      { createdAt: '2026-03-23T03:00:00Z', details: [{ raw: 'Status changed from *Developed to Closed' }] },
    ]);
  };
  const stored = async (id: number) => (await getWorkItem(db, `OP-${id}`))!;
  const result = async (id: number) => [lateOpeningState(await stored(id)), (await stored(id)).weekOffset];
  const decide = (who: Client, id: number, decision: unknown) =>
    who.request<Answer>('PATCH', `/api/work-items/OP-${id}/late-opening`, { decision });
  const ledger = async (id: number) =>
    (await db.one<{ total: string }>('SELECT total FROM ticket_scores WHERE ticket_id = $1', [`OP-${id}`]))?.total;

  it('the sync counts the real day for R&D, and leaves the others to a lead', async () => {
    assert.deepEqual(await result(1), ['counted', 0]);
    assert.deepEqual(await result(2), ['waiting', 3]);
    assert.deepEqual(await result(4), [null, 3]);
  });

  it('fills in tickets stored before this was kept: lists them first, then saves, once', async () => {
    const complete = await stored(1);
    const { lateOpening: _dropped, ...old } = complete;
    await upsertWorkItem(db, { ...old, weekOffset: 3, note: 'edited in myTask' });
    const dry = await sync.fillLateOpenings({ closedFrom: '2026-01-01', apply: false });
    assert.deepEqual(
      dry.changes.map((c) => [c.ticketId, c.state, c.weekOffsetFrom, c.weekOffsetTo]),
      [['OP-1', 'counted', 3, 0]],
    );
    assert.deepEqual([dry.updated, (await stored(1)).lateOpening], [0, undefined]);
    assert.equal((await sync.fillLateOpenings({ closedFrom: '2026-01-01', only: ['OP-2'], apply: true })).read, 1);
    assert.equal((await stored(1)).lateOpening, undefined);
    const saved = await sync.fillLateOpenings({ closedFrom: '2026-01-01', apply: true });
    assert.deepEqual([saved.updated, saved.errors], [1, []]);
    assert.deepEqual(await stored(1), { ...complete, note: 'edited in myTask' });
    assert.deepEqual((await sync.fillLateOpenings({ closedFrom: '2026-01-01', apply: true })).changes, []);
    assert.equal((await sync.sync('manual', null, { full: true })).updated, 0);
  });

  it('only a lead decides, never about their own ticket, and only when there is something to decide', async () => {
    assert.equal((await decide(member, 2, 'accepted')).status, 403);
    assert.equal((await decide(admin, 3, 'accepted')).status, 403);
    assert.equal((await decide(admin, 2, 'maybe')).status, 400);
    assert.equal((await decide(admin, 4, 'accepted')).body.ok, false);
    assert.deepEqual(await result(2), ['waiting', 3]);
    assert.deepEqual(await result(3), ['waiting', 3]);
  });

  it('confirming the day changes the score at once, is written down, and outlives the next sync', async () => {
    const res = await decide(admin, 2, 'accepted');
    assert.equal(res.body.ok, true, JSON.stringify(res.body));
    assert.deepEqual(await result(2), ['counted', 0]);
    const confirmed = Number(await ledger(2));
    op.tickets.get(2)!.updatedAt = '2026-03-24T03:00:00Z';
    await sync.sync('manual', null, { full: true });
    assert.deepEqual(await result(2), ['counted', 0]);
    const log = await db.query<{ target: string; actor_id: string; detail: Record<string, unknown> }>(
      `SELECT target, actor_id, detail FROM audit_log WHERE action = 'work_item.late_opening'`,
    );
    assert.deepEqual(log, [
      {
        target: 'OP-2',
        actor_id: 'chanachai',
        detail: { decision: 'accepted', sentOn: '2026-02-20', openedOn: '2026-03-18', weekOffsetFrom: 3, weekOffsetTo: 0 },
      },
    ]);
    assert.equal((await decide(admin, 1, 'rejected')).body.ok, true);
    assert.deepEqual(await result(1), ['rejected', 3]);
    assert.ok(Number(await ledger(1)) < confirmed);
  });

  it('a general edit cannot slip a decision in', async () => {
    const ticket = await stored(1);
    const res = await admin.request<Answer>('PATCH', '/api/work-items/OP-1', {
      ticket: { ...ticket, note: 'x', lateOpening: { ...ticket.lateOpening, decision: 'accepted' } },
    });
    assert.ok(res.status < 300, JSON.stringify(res.body));
    assert.equal(lateOpeningState(await stored(1)), 'rejected');
  });

  it('nothing changes once the scores of that month are locked', async () => {
    await db.query(
      `INSERT INTO kpi_snapshots (period_type, period_key, person_id, track, nickname, score)
       VALUES ('month', '2026-03', 'nakarin', 'RND', 'N', '{}')`,
    );
    const res = await decide(admin, 2, 'rejected');
    assert.equal(res.body.ok, false);
    assert.deepEqual(await result(2), ['counted', 0]);
  });
});
