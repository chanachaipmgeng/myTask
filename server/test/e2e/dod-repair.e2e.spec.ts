import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Ticket } from '../../../shared/domain/models';
import { readConfig } from '../../src/config';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { migrateWithUrl } from '../../src/db/migrate';
import { repairDodPassed } from '../../src/integrations/openproject/dod-repair';
import { OpenProjectClient } from '../../src/integrations/openproject/openproject.client';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, closedAt, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { resetDatabase, testDatabaseUrl } from './harness';

describe('e2e: repairing closed tickets that an unticked "Check pass" box kept from passing DoD', () => {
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
    await db.query(
      `INSERT INTO people (id, nickname, level, track) VALUES ('approver', 'A', 'Mid', 'RND') ON CONFLICT DO NOTHING`,
    );
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    client = (await sync.getClient())!;
  });

  after(async () => {
    await db?.onModuleDestroy();
    await op?.close();
  });

  /** Closed tickets as the old sync left them: read while open, then not passed when they closed. */
  const seed = async (ids: number[]) => {
    for (const id of ids) {
      op.tickets.set(id, { ...fakeTicket(id, '2026-12-18T03:00:00Z', 'Closed'), customField201: false });
      op.activities.set(id, closedAt('2026-12-18T03:00:00Z'));
    }
    await sync.sync('manual', null, { full: true });
    for (const id of ids) await edit(id, { dodPassed: false });
  };
  const stored = async (id: number) => (await getWorkItem(db, `OP-${id}`))!;
  const edit = async (id: number, over: Partial<Ticket>) => upsertWorkItem(db, { ...(await stored(id)), ...over });
  /** The audit log is append-only, so each test looks at what it added. */
  const audits = () =>
    db.query<{ target: string; actor_id: string }>(
      `SELECT target, actor_id FROM audit_log WHERE action = 'work_item.dod_repair' ORDER BY id`,
    );
  const run = (over: Partial<Parameters<typeof repairDodPassed>[2]> = {}) =>
    repairDodPassed(db, client, { closedFrom: '2026-01-01', only: null, apply: true, approvedBy: 'approver', ...over });

  beforeEach(async () => {
    await db.query('DELETE FROM work_items');
    await db.query('DELETE FROM kpi_snapshots');
    op.tickets.clear();
    op.activities.clear();
  });

  it('a dry run lists the ticket and writes nothing', async () => {
    await seed([100]);
    const before = await stored(100);
    const dry = await run({ apply: false });
    assert.deepEqual([dry.checked, dry.fixes.map((f) => f.ticketId), dry.applied], [1, ['OP-100'], 0]);
    assert.deepEqual(await stored(100), before);
  });

  it('apply marks it passed once, changes nothing else, and leaves an audit entry', async () => {
    await seed([100]);
    const before = await stored(100);
    const logged = (await audits()).length;
    assert.equal((await run()).applied, 1);
    assert.deepEqual(await stored(100), { ...before, dodPassed: true });
    assert.deepEqual((await audits()).slice(logged), [{ target: 'OP-100', actor_id: 'approver' }]);
    assert.deepEqual([(await run()).checked, (await audits()).length], [0, logged + 1]);
  });

  it('leaves the ticket exactly as a later full sync would store it', async () => {
    await seed([100]);
    await run();
    const full = await sync.sync('manual', null, { full: true });
    assert.deepEqual([full.updated, full.unchanged], [0, 1]);
  });

  it('keeps a ticket whose unit test is recorded as not passed, and one that is open', async () => {
    await seed([100, 101]);
    op.tickets.get(100)!['customField195'] = 'ไม่ผ่าน';
    await edit(101, { closed: false, closedOn: null });
    const res = await run();
    assert.deepEqual([res.checked, res.notPassed, res.applied], [1, ['OP-100'], 0]);
    assert.equal((await stored(100)).dodPassed, false);
  });

  it('only touches the tickets it was given, and goes on when one cannot be read', async () => {
    await seed([100, 101, 102]);
    op.tickets.delete(101);
    const res = await run({ only: ['OP-101', 'OP-102'] });
    assert.deepEqual([res.checked, res.failed, res.applied], [2, ['OP-101'], 1]);
    assert.deepEqual([(await stored(100)).dodPassed, (await stored(102)).dodPassed], [false, true]);
  });

  for (const [type, key] of [['month', '2026-12'], ['quarter', '2026-Q4']]) {
    it(`leaves tickets of a locked period alone (${key})`, async () => {
      await seed([100]);
      await db.query(
        `INSERT INTO kpi_snapshots (period_type, period_key, person_id, track, nickname, score)
         VALUES ($1, $2, 'approver', 'RND', 'A', '{}')`,
        [type, key],
      );
      const res = await run();
      assert.deepEqual([res.locked.length, res.fixes.length, res.applied], [1, 0, 0]);
      assert.equal((await stored(100)).dodPassed, false);
    });
  }
});
