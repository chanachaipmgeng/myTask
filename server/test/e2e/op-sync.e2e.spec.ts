import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { readConfig } from '../../src/config';
import { updateSettingsTransactional } from '../../src/data/settings.repo';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { migrateWithUrl } from '../../src/db/migrate';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, closedAt, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { resetDatabase, testDatabaseUrl } from './harness';

describe('e2e: myProject sync writes only what changed', () => {
  let op: FakeOpenProject;
  let db: Db;
  let sync: OpenProjectSyncService;

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    await migrateWithUrl(url, false);
    op = await startFakeOpenProject();
    const config = readConfig({ DATABASE_URL: url, OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test' });
    db = new Db(config);
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
  });

  after(async () => {
    await db?.onModuleDestroy();
    await op?.close();
  });

  beforeEach(async () => {
    await db.query('DELETE FROM work_items');
    await db.query('DELETE FROM sync_runs');
    op.tickets.clear();
    op.listed.clear();
    op.activities.clear();
    op.failActivitiesFor.clear();
    op.tickets.set(100, fakeTicket(100, '2026-12-21T03:00:00Z', 'Closed'));
    op.activities.set(100, closedAt('2026-11-28T03:00:00Z'));
    const first = await sync.sync('manual', null, { full: true });
    assert.deepEqual([first.status, first.added], ['success', 1]);
    op.activityCalls.length = 0;
  });

  const row = async () =>
    (await db.one<{ updated_at: Date; closed_on: string }>(
      `SELECT updated_at, closed_on::text AS closed_on FROM work_items WHERE op_id = 100`,
    ))!;

  it('counts an unchanged ticket, does not write it and does not read its history', async () => {
    const before = await row();
    const second = await sync.sync('manual', null);
    assert.deepEqual([second.added, second.updated, second.unchanged], [0, 0, 1]);
    assert.deepEqual(await row(), before);
    assert.equal(before.closed_on, '2026-11-28');
    assert.deepEqual(op.activityCalls, []);
  });

  it('does not write an identical ticket in a full sync', async () => {
    const before = await row();
    const full = await sync.sync('manual', null, { full: true });
    assert.deepEqual([full.updated, full.unchanged], [0, 1]);
    assert.deepEqual(await row(), before);
  });

  it('keeps a local edit until the ticket changes in myProject', async () => {
    const ticket = (await getWorkItem(db, 'OP-100'))!;
    await upsertWorkItem(db, { ...ticket, actualMd: 3 });
    await sync.sync('manual', null);
    assert.equal((await getWorkItem(db, 'OP-100'))?.actualMd, 3);
  });

  it('picks up time logged without another edit, and keeps the other local edits', async () => {
    const ticket = (await getWorkItem(db, 'OP-100'))!;
    await upsertWorkItem(db, { ...ticket, estimateMd: 4 });
    op.tickets.set(100, { ...op.tickets.get(100)!, spentTime: 'PT6H' });
    assert.equal((await sync.sync('manual', null)).updated, 1);
    const after = (await getWorkItem(db, 'OP-100'))!;
    assert.deepEqual([after.actualMd, after.estimateMd, after.closedOn], [1, 4, '2026-11-28']);
    assert.equal((await sync.sync('manual', null)).unchanged, 1);
  });

  it('reads logged time once for tickets stored before it was tracked', async () => {
    await db.query(`UPDATE work_items SET data = data - 'opSpentTime' WHERE op_id = 100`);
    op.tickets.set(100, { ...op.tickets.get(100)!, spentTime: 'PT6H' });
    await sync.sync('manual', null);
    assert.equal((await getWorkItem(db, 'OP-100'))?.actualMd, 1);
    assert.equal((await sync.sync('manual', null)).unchanged, 1);
  });

  it('is not a failed run when one ticket cannot be read and the rest did not change', async () => {
    op.tickets.set(101, fakeTicket(101, '2026-12-22T03:00:00Z', 'Closed'));
    op.failActivitiesFor.add(101);
    const res = await sync.sync('manual', null);
    assert.deepEqual([res.status, res.unchanged, res.errors.length], ['success', 1, 1]);
  });

  it('saves a ticket edited after its close without moving the close date', async () => {
    op.tickets.set(100, { ...fakeTicket(100, '2026-12-22T03:00:00Z', 'Closed'), subject: 'Renamed' });
    const next = await sync.sync('manual', null);
    assert.equal(next.updated, 1);
    assert.equal((await getWorkItem(db, 'OP-100'))?.title, 'Renamed');
    assert.equal((await row()).closed_on, '2026-11-28');
  });

  it('never puts an older copy over a newer one, not even in a full sync', async () => {
    op.listed.set(100, op.tickets.get(100)!);
    op.tickets.set(100, { ...fakeTicket(100, '2026-12-22T03:00:00Z', 'Closed'), subject: 'Renamed' });
    const ticket = (await getWorkItem(db, 'OP-100'))!;
    await upsertWorkItem(db, { ...ticket, title: 'Renamed', opUpdatedAt: '2026-12-22T03:00:00Z' });
    await sync.sync('manual', null, { full: true });
    assert.equal((await getWorkItem(db, 'OP-100'))?.title, 'Renamed');
  });

  for (const full of [false, true]) {
    it(`does not put back older logged time from a page read earlier (${full ? 'full' : 'regular'} sync)`, async () => {
      op.listed.set(100, op.tickets.get(100)!);
      op.tickets.set(100, { ...op.tickets.get(100)!, spentTime: 'PT6H' });
      const ticket = (await getWorkItem(db, 'OP-100'))!;
      await upsertWorkItem(db, { ...ticket, actualMd: 1, opSpentTime: 'PT6H' });
      await sync.sync('manual', null, { full });
      const after = (await getWorkItem(db, 'OP-100'))!;
      assert.deepEqual([after.actualMd, after.opSpentTime], [1, 'PT6H']);
    });
  }

  it('applies changed settings in a full sync although myProject did not change', async () => {
    const setHours = (hours: number) =>
      updateSettingsTransactional(db, (s) => ({ ...s, hoursPerMd: hours }), null);
    await setHours(3);
    try {
      assert.equal((await sync.sync('manual', null, { full: true })).updated, 1);
      assert.equal((await getWorkItem(db, 'OP-100'))?.estimateMd, 2);
    } finally {
      await setHours(6);
    }
  });
});
