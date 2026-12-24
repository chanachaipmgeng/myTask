import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { IntegrationsController } from '../../src/api/integrations.controller';
import type { VisibilityScopeService } from '../../src/auth/visibility-scope.service';
import { AppConfig, readConfig } from '../../src/config';
import { updateSettingsTransactional } from '../../src/data/settings.repo';
import { getWorkItem, queryWorkItemsPage, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { migrateWithUrl } from '../../src/db/migrate';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, closedAt, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { resetDatabase, testDatabaseUrl } from './harness';

describe('e2e: myProject sync writes only what changed', () => {
  let op: FakeOpenProject;
  let db: Db;
  let sync: OpenProjectSyncService;
  let config: AppConfig;

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    await migrateWithUrl(url, false);
    op = await startFakeOpenProject();
    config = readConfig({ DATABASE_URL: url, OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test' });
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
    op.notOnPages.clear();
    op.activities.clear();
    op.failActivitiesFor.clear();
    op.timeEntries.length = 0;
    op.timeEntryCalls.length = 0;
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

  describe('time logged in myProject itself, which does not touch the ticket', () => {
    /** Logs time on a ticket the way myProject does: the ticket keeps its date, so no page lists it. */
    const logTime = (id: number, hours: string, total: string, updatedAt = new Date().toISOString()) => {
      op.timeEntries.push({ id: op.timeEntries.length + 1, hours, updatedAt, _links: { workPackage: { href: `/api/v3/work_packages/${id}` } } });
      op.tickets.set(id, { ...op.tickets.get(id)!, spentTime: total });
      op.notOnPages.add(id);
    };
    const actualMd = async () => (await getWorkItem(db, 'OP-100'))?.actualMd;

    it('is picked up by the next scheduled run, from the changed entries alone', async () => {
      await sync.sync('schedule', null);
      op.timeEntryCalls.length = 0;
      logTime(100, 'PT6H', 'PT6H');
      const res = await sync.sync('schedule', null);
      assert.deepEqual([res.status, res.updated, await actualMd()], ['success', 1, 1]);
      assert.equal(op.timeEntryCalls.length, 1);
      assert.match(op.timeEntryCalls[0]!, /updatedAt/);
    });

    it('is found later when a run missed it, and goes away when it is deleted in myProject', async () => {
      logTime(100, 'PT6H', 'PT6H', '2026-12-01T03:00:00Z');
      assert.equal((await sync.sync('manual', null)).updated, 1);
      assert.equal(await actualMd(), 1);
      op.timeEntries.length = 0;
      op.tickets.set(100, { ...op.tickets.get(100)!, spentTime: null });
      assert.equal((await sync.sync('manual', null)).updated, 1);
      assert.equal(await actualMd(), 0);
    });

    it('leaves out tickets that are not ours', async () => {
      op.tickets.set(200, fakeTicket(200, '2026-12-01T03:00:00Z', 'Closed'));
      await sync.sync('schedule', null);
      await db.query('DELETE FROM work_items WHERE op_id = 200');
      op.opened.length = 0;
      logTime(200, 'PT6H', 'PT6H');
      await sync.sync('schedule', null);
      assert.deepEqual([op.opened, await getWorkItem(db, 'OP-200')], [[], null]);
    });
  });

  it('is not a failed run when one ticket cannot be read and the rest did not change', async () => {
    op.tickets.set(101, fakeTicket(101, '2026-12-22T03:00:00Z', 'Closed'));
    op.failActivitiesFor.add(101);
    const res = await sync.sync('manual', null);
    assert.deepEqual([res.status, res.unchanged, res.errors.length], ['success', 1, 1]);
  });

  it('reads a ticket again in the next run when it could not be read, though no page lists it any more', async () => {
    const title = async () =>
      (await db.one<{ title: string }>('SELECT title FROM work_items WHERE op_id = 100'))!.title;
    op.tickets.set(100, { ...fakeTicket(100, '2026-12-22T03:00:00Z', 'Closed'), subject: 'New title' });
    op.tickets.set(101, fakeTicket(101, '2026-12-22T03:00:00Z', 'In progress'));
    op.failActivitiesFor.add(100);
    const first = await sync.sync('manual', null);
    assert.deepEqual([first.status, first.added, first.errors.length], ['success', 1, 1]);

    op.notOnPages.add(100);
    const still = await sync.sync('manual', null);
    assert.equal(still.errors.length, 1, 'a ticket that still cannot be read stays on the list');
    op.failActivitiesFor.clear();
    const next = await sync.sync('manual', null);
    assert.deepEqual([next.updated, next.errors.length], [1, 0]);
    assert.equal(await title(), 'New title');

    op.tickets.set(100, { ...fakeTicket(100, '2026-12-22T04:00:00Z', 'Closed'), subject: 'Newer title' });
    op.notOnPages.clear();
    op.failActivitiesFor.add(100);
    assert.equal((await sync.sync('manual', null)).errors.length, 1);
    op.tickets.delete(100);
    assert.deepEqual((await sync.sync('manual', null)).errors, [], 'a ticket deleted in myProject is let go');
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

  describe('pilot stage', () => {
    let pilot: OpenProjectSyncService;

    before(async () => {
      const config = readConfig({
        DATABASE_URL: testDatabaseUrl(),
        OPENPROJECT_URL: op.url,
        OPENPROJECT_API_TOKEN: 'test',
        OPENPROJECT_TEAM_STAGING: 'rd',
      });
      pilot = new OpenProjectSyncService(db, config, new SchedulerRegistry());
      await db.query(`INSERT INTO departments (id, name) VALUES ('d-pilot', 'Pilot')`);
      await db.query(`INSERT INTO teams (id, name, department_id) VALUES ('pilot', 'Pilot', 'd-pilot')`);
      await db.query(
        `INSERT INTO people (id, nickname, level, track, team_id, active, openproject_user_id)
         VALUES ('left', 'Left', 'Mid', 'SUP', 'pilot', false, 21), ('stays', 'Stays', 'Mid', 'SUP', 'pilot', true, 22)`,
      );
    });

    after(async () => {
      await db.query('DELETE FROM work_items');
      await db.query(`DELETE FROM people WHERE id IN ('left', 'stays')`);
    });

    beforeEach(async () => {
      await db.query(`UPDATE people SET active = (id = 'stays') WHERE team_id = 'pilot'`);
      const ticket = fakeTicket(101, '2026-12-22T03:00:00Z', 'Closed');
      ticket._links!['assignee'] = { href: '/api/v3/users/21', title: 'Left' };
      op.tickets.set(101, ticket);
      op.activities.set(101, closedAt('2026-12-01T03:00:00Z'));
    });

    it('keeps the tickets of someone who left a team that is in use', async () => {
      const res = await pilot.sync('manual', null);
      // Ticket 100 belongs to a myProject user nobody here is linked to.
      assert.deepEqual([res.added, res.skipped], [1, 1]);
      const ticket = (await getWorkItem(db, 'OP-101'))!;
      assert.deepEqual([ticket.assigneeId, ticket.currentAssigneeId, ticket.track], ['left', 'left', 'SUP']);
      const page = await queryWorkItemsPage(db, { rdStagingPeopleIds: ['stays'], limit: 25, offset: 0 });
      assert.ok(page.items.some((t) => t.id === 'OP-101'));
    });

    it('leaves out a team where nobody is switched on, and says how many tickets', async () => {
      await db.query(`UPDATE people SET active = false WHERE team_id = 'pilot'`);
      const res = await pilot.sync('manual', null);
      assert.deepEqual([res.added, res.skipped], [0, 2]);
      const run = await db.one<{ skipped: number }>('SELECT skipped FROM sync_runs ORDER BY id DESC LIMIT 1');
      assert.equal(run?.skipped, 2);
      assert.equal((await sync.sync('manual', null)).skipped, 0);
    });

    it('treats a ticket assigned to a myProject group like one nobody owns yet', async () => {
      op.tickets.get(101)!._links!['assignee'] = { href: '/api/v3/groups/14', title: 'RD-Infrastructure' };
      const res = await pilot.sync('manual', null);
      assert.deepEqual([res.added, res.skipped], [1, 1]);
      assert.equal((await getWorkItem(db, 'OP-101'))?.assigneeId, '');
      assert.deepEqual(await db.query('SELECT 1 FROM op_users_seen WHERE op_user_id = 14'), []);
    });

    it('later adds the tickets it once left out, though myProject has not changed them', async () => {
      await db.query(`UPDATE people SET active = false WHERE team_id = 'pilot'`);
      await pilot.sync('manual', null);
      await db.query(`UPDATE people SET active = true WHERE team_id = 'pilot'`);
      op.notOnPages.add(100).add(101);
      op.activityCalls.length = 0;
      const res = await pilot.sync('manual', null);
      assert.deepEqual([res.added, res.updated, res.unchanged], [1, 0, 0]);
      assert.deepEqual(op.activityCalls, [101]);
    });

    it('syncing people switches nobody off who is in use, only people locked in myProject', async () => {
      const support = { customField1: { title: 'Pilot' }, customField2: { title: 'OP-Customers Service' } };
      const other = { customField1: { title: 'Elsewhere' }, customField2: { title: 'BD-Sales' } };
      op.users.splice(
        0,
        op.users.length,
        { id: 21, name: 'Left', login: 'left', status: 'locked', _links: support },
        { id: 22, name: 'Stays', login: 'stays', status: 'active', _links: support },
        { id: 23, name: 'New mate', login: 'newmate', status: 'active', _links: support },
        { id: 24, name: 'New elsewhere', login: 'newelsewhere', status: 'active', _links: other },
      );
      const res = await pilot.syncUsers(null);
      assert.deepEqual([res.errors, res.deactivated], [[], 0]);
      const rows = await db.query<{ id: string; active: boolean }>(
        `SELECT id, active FROM people WHERE openproject_user_id BETWEEN 21 AND 24 ORDER BY openproject_user_id`,
      );
      assert.deepEqual(rows.map((r) => [r.id, r.active]), [
        ['left', false],
        ['stays', true],
        ['newmate', true],
        ['newelsewhere', false],
      ]);
    });
  });

  describe('statuses renamed in myProject', () => {
    const registry = async () =>
      Object.fromEntries(
        (
          await db.query<{ op_status_id: number; name: string; stage_bucket: string; is_closed: boolean }>(
            'SELECT op_status_id, name, stage_bucket, is_closed FROM master_statuses WHERE op_status_id IS NOT NULL',
          )
        ).map((r) => [r.op_status_id, [r.name, r.stage_bucket, r.is_closed]]),
      );

    beforeEach(async () => {
      await db.query('DELETE FROM master_statuses');
      op.statuses.splice(
        0,
        op.statuses.length,
        { id: 2, name: 'Delayed' },
        { id: 12, name: 'Closed', isClosed: true },
        { id: 14, name: 'Waiting for Code Review' },
      );
      await sync.sync('manual', null);
      // myProject moves the name from one status to another.
      op.statuses.splice(
        0,
        op.statuses.length,
        { id: 2, name: 'Waiting for Code Review' },
        { id: 12, name: 'Closed', isClosed: true },
        { id: 14, name: 'Rejected/Cancelled', isClosed: true },
      );
    });

    after(() => {
      op.statuses.length = 0;
    });

    it('follows a name that moved to another status', async () => {
      await sync.sync('manual', null);
      assert.deepEqual(await registry(), {
        2: ['Waiting for Code Review', 'Code Review', false],
        12: ['Closed', 'Done', true],
        14: ['Rejected/Cancelled', 'Done', true],
      });
    });

    it('keeps the stage the admin chose when only the name changes', async () => {
      await db.query(`UPDATE master_statuses SET stage_bucket = 'Backlog' WHERE op_status_id = 2`);
      await sync.sync('manual', null);
      assert.deepEqual((await registry())[2], ['Waiting for Code Review', 'Backlog', false]);
    });

    it('the live check reports only the names the system registry lacks', async () => {
      const report = async () => {
        const controller = new IntegrationsController(db, sync, {} as VisibilityScopeService, config);
        const audit = (await controller.openProjectSyncAudit()) as { statuses?: { unmapped: { name: string }[] } };
        return audit.statuses?.unmapped.map((s) => s.name);
      };
      await sync.sync('manual', null);
      // The registry has both renamed statuses, though the pairs in the settings do not.
      assert.deepEqual(await report(), []);
      op.statuses.push({ id: 15, name: 'Brand new status' });
      assert.deepEqual(await report(), ['Brand new status']);
    });

    it('reads a ticket again when it is open or closed against its status', async () => {
      const cancelled = fakeTicket(101, '2026-12-20T03:00:00Z', 'Closed');
      cancelled._links!['status'] = { href: '/api/v3/statuses/14', title: 'Rejected/Cancelled' };
      op.tickets.set(101, cancelled);
      op.activities.set(101, [
        { createdAt: '2026-12-19T03:00:00Z', details: [{ raw: 'Status changed from In progress to Rejected/Cancelled' }] },
      ]);
      await sync.sync('manual', null);
      // As stored while the registry still had the old names.
      await db.query(
        `UPDATE work_items SET closed = false, closed_on = NULL,
           data = data || '{"closed": false, "closedOn": null, "workflowStatus": "Backlog"}'::jsonb
         WHERE op_id = 101`,
      );
      op.listed.clear();
      const res = await sync.sync('manual', null);
      const ticket = (await getWorkItem(db, 'OP-101'))!;
      assert.deepEqual([ticket.closed, ticket.closedOn, ticket.workflowStatus], [true, '2026-12-19', 'Done']);
      assert.equal(res.updated, 1);
      assert.equal((await sync.sync('manual', null)).updated, 0);
    });
  });
});
