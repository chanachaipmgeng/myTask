import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Ticket } from '../../../shared/domain/models';
import { readConfig } from '../../src/config';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { migrateWithUrl } from '../../src/db/migrate';
import { repairCloseDates } from '../../src/integrations/openproject/close-date-repair';
import { OpenProjectClient } from '../../src/integrations/openproject/openproject.client';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, closedAt, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { resetDatabase, testDatabaseUrl } from './harness';

const WRONG = '2026-12-21';
const REAL = '2026-11-28';

describe('e2e: repairing wrong close dates', () => {
  let op: FakeOpenProject;
  let db: Db;
  let sync: OpenProjectSyncService;
  let client: OpenProjectClient;

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    await migrateWithUrl(url, false);
    op = await startFakeOpenProject();
    const config = readConfig({ DATABASE_URL: url, OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test' });
    db = new Db(config);
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    client = (await sync.getClient())!;
  });

  after(async () => {
    await db?.onModuleDestroy();
    await op?.close();
  });

  /** Tickets as the old sync left them: closed on the day of the last edit, 5 weeks late instead of 1. */
  const seed = async (ids: number[]) => {
    for (const id of ids) {
      op.tickets.set(id, fakeTicket(id, `${WRONG}T03:00:00Z`, 'Closed'));
      op.activities.set(id, []);
    }
    await sync.sync('manual', null, { full: true });
    for (const id of ids) {
      const ticket = await stored(id);
      assert.deepEqual([ticket.closedOn, ticket.weekOffset], [WRONG, 5]);
      await upsertWorkItem(db, { ...ticket, actualMd: 3 });
      op.activities.set(id, closedAt(`${REAL}T03:00:00Z`));
    }
  };
  const edit = async (id: number, over: Partial<Ticket>) => upsertWorkItem(db, { ...(await stored(id)), ...over });
  const stored = async (id: number) => (await getWorkItem(db, `OP-${id}`))!;
  const audits = () =>
    db.query<{ target: string; detail: Record<string, unknown> }>(
      `SELECT target, detail FROM audit_log WHERE action = 'work_item.close_date_repair' ORDER BY id`,
    );
  const run = (apply: boolean, since = '2026-12-09') => repairCloseDates(db, client, { since, apply, actorId: null });

  beforeEach(async () => {
    await db.query('DELETE FROM work_items');
    await db.query('DELETE FROM kpi_snapshots');
    op.tickets.clear();
    op.activities.clear();
    op.failActivitiesFor.clear();
  });

  it('a dry run lists the wrong ticket and writes nothing', async () => {
    await seed([100]);
    const before = await stored(100);
    const logged = (await audits()).length;
    const dry = await run(false);
    assert.deepEqual(dry.fixes.map((f) => [f.ticketId, f.from, f.to]), [['OP-100', WRONG, REAL]]);
    assert.deepEqual([dry.checked, dry.applied], [1, 0]);
    assert.deepEqual(await stored(100), before);
    assert.equal((await audits()).length, logged);
  });

  it('apply fixes only the close date and lateness, once, with an audit entry', async () => {
    await seed([100]);
    const before = await stored(100);
    const logged = (await audits()).length;
    assert.equal((await run(true)).applied, 1);
    assert.deepEqual(await stored(100), { ...before, closedOn: REAL, replyDate: REAL, weekOffset: 1 });
    const data = await db.one<{ d: string }>(`SELECT data->>'closedOn' AS d FROM work_items WHERE op_id = 100`);
    assert.equal(data?.d, REAL);
    const log = (await audits()).slice(logged);
    assert.equal(log.length, 1);
    assert.equal(log[0]?.target, 'OP-100');
    assert.deepEqual([log[0]?.detail['from'], log[0]?.detail['to']], [WRONG, REAL]);
    const second = await run(true);
    assert.deepEqual([second.checked, second.fixes.length, second.applied], [1, 0, 0]);
  });

  it('keeps the lateness when it does not come from the close date', async () => {
    await seed([100, 101]);
    await edit(100, { devDeliveredOn: '2026-11-19' });
    await edit(101, { weekOffset: 2 });
    await run(true);
    assert.deepEqual([(await stored(100)).closedOn, (await stored(100)).weekOffset], [REAL, 5]);
    assert.deepEqual([(await stored(101)).closedOn, (await stored(101)).weekOffset], [REAL, 2]);
  });

  it('keeps a reply date that was typed in myProject, and the lateness that follows it', async () => {
    await seed([100]);
    await edit(100, { replyDate: '2026-12-01', slaAutoFilled: { policy: true }, weekOffset: 2 });
    await run(true);
    const after = await stored(100);
    assert.deepEqual([after.closedOn, after.replyDate, after.weekOffset], [REAL, '2026-12-01', 2]);
  });

  it('leaves the ticket exactly as a full sync would store it', async () => {
    await seed([100]);
    await edit(100, { actualMd: 0 });
    assert.equal((await run(true)).applied, 1);
    const full = await sync.sync('manual', null, { full: true });
    assert.deepEqual([full.updated, full.unchanged], [0, 1]);
  });

  for (const [type, key] of [['month', '2026-11'], ['month', '2026-12'], ['quarter', '2026-Q4']]) {
    it(`leaves tickets of a locked period alone (${key})`, async () => {
      await seed([100]);
      await db.query(
        `INSERT INTO people (id, nickname, level, track) VALUES ('locker', 'L', 'Mid', 'RND') ON CONFLICT DO NOTHING`,
      );
      await db.query(
        `INSERT INTO kpi_snapshots (period_type, period_key, person_id, track, nickname, score)
         VALUES ($1, $2, 'locker', 'RND', 'L', '{}')`,
        [type, key],
      );
      const res = await run(true);
      assert.deepEqual([res.locked.length, res.fixes.length, res.applied], [1, 0, 0]);
      assert.equal((await stored(100)).closedOn, WRONG);
    });
  }

  it('goes on when one history fails, and reports tickets without a close in their history', async () => {
    await seed([100, 101, 102]);
    op.failActivitiesFor.add(101);
    op.activities.set(102, []);
    const res = await run(true);
    assert.deepEqual([res.failed, res.noHistory, res.applied], [['OP-101'], ['OP-102'], 1]);
    assert.equal((await stored(101)).closedOn, WRONG);
  });

  it('skips tickets last edited before the given day, open ones and deleted ones', async () => {
    await seed([100, 101, 102]);
    await db.query('UPDATE work_items SET deleted_at = now() WHERE op_id = 100');
    await edit(101, { closed: false, closedOn: null });
    assert.equal((await run(false, '2026-12-21')).checked, 1);
    assert.equal((await run(false, '2026-12-22')).checked, 0);
  });

  it('does not overwrite a ticket that changed while the histories were read', async () => {
    await seed([100]);
    const racing = {
      getActivities: async (id: number) => {
        const history = await client.getActivities(id);
        await edit(id, { opUpdatedAt: '2026-12-22T09:00:00Z' });
        return history;
      },
    } as unknown as OpenProjectClient;
    const res = await repairCloseDates(db, racing, { since: '2026-12-09', apply: true, actorId: null });
    assert.deepEqual([res.fixes.length, res.applied], [1, 0]);
    assert.equal((await stored(100)).closedOn, WRONG);
  });
});
