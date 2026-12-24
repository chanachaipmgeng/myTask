import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Ticket } from '../../../shared/domain/models';
import { readConfig } from '../../src/config';
import { updateSettingsTransactional } from '../../src/data/settings.repo';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, closedAt, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

interface Detail {
  ok: boolean;
  source: 'live' | 'offline';
  ticket: Ticket;
  live: Record<string, unknown> | null;
  ticketIsCurrent: boolean;
  lastSyncedAt: string | null;
  interrupts: { by: { id: string; title: string | null }[]; of: { id: string; title: string | null }[] };
  scores: { week: number; accuracy: number; review: number; reopen: number; total: number | null };
}

const LIVE_KEYS = ['solution', 'testFailDetail', 'testFailTypes', 'immediateId', 'effectFromImmediate', 'opUnitTest'];
const OLD = '2026-12-20T03:00:00Z';
const NEW = '2026-12-21T03:00:00Z';

describe('e2e: opening a ticket reads it from myProject', () => {
  let api: ChildProcess | undefined;
  let op: FakeOpenProject;
  let db: Db;
  let sync: OpenProjectSyncService;
  const lead = new Client();
  const member = new Client();

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    op = await startFakeOpenProject();
    api = await startApi(url, { OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test' });
    const config = readConfig({ DATABASE_URL: url, OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test' });
    db = new Db(config);
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    await db.query(`UPDATE people SET openproject_user_id = 10 WHERE id = 'nakarin'`);
    await db.query(`UPDATE people SET openproject_user_id = 11 WHERE id = 'paweena'`);
    await lead.login('chanachai');
    await member.login('nakarin');
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
    await op?.close();
  });

  beforeEach(async () => {
    await db.query(`DELETE FROM work_items WHERE source = 'openproject'`);
    await db.query('DELETE FROM sync_runs');
    await db.query('DELETE FROM sync_blocklist');
    await db.query('DELETE FROM notifications');
    await db.query(`UPDATE settings SET value = '{"openproject": true, "gitlab": true}' WHERE key = 'sync_sources_enabled'`);
    op.down = false;
    op.tickets.clear();
    op.activities.clear();
    op.attachments.clear();
    op.tickets.set(100, wp(OLD, 'In progress'));
    assert.equal((await sync.sync('manual', null, { full: true })).added, 1);
    op.opened.length = 0;
  });

  const wp = (updatedAt: string, status: 'Closed' | 'In progress' | '*Testing in Progress') => ({
    ...fakeTicket(100, updatedAt, status as 'Closed'),
    customField217: { raw: 'Patched postLeave' },
    customField215: 'Hours cut as days',
    customField48: '16289',
  });
  const open = async (who = lead) => who.get<Detail>('/api/work-items/OP-100/detail');
  const stored = async () => (await getWorkItem(db, 'OP-100'))!;
  const updatedAt = async () =>
    (await db.one<{ u: string }>(`SELECT updated_at::text AS u FROM work_items WHERE op_id = 100`))!.u;

  const setProjects = (catalog: { id: number; identifier: string; name: string; active: boolean }[], projects: string[] = []) =>
    updateSettingsTransactional(
      db,
      (s) => ({ ...s, openprojectProjectCatalog: catalog, openprojectMapping: { ...s.openprojectMapping, projects } }),
      null,
    );

  it('shows and saves the new values when the ticket is newer in myProject', async () => {
    op.tickets.set(100, { ...wp(NEW, 'Closed'), subject: 'Renamed', spentTime: 'PT6H' });
    op.activities.set(100, closedAt('2026-12-18T03:00:00Z'));
    const { body } = await open();
    assert.deepEqual(
      [body.source, body.ticketIsCurrent, body.ticket.title, body.ticket.closedOn, body.ticket.actualMd],
      ['live', true, 'Renamed', '2026-12-18', 1],
    );
    assert.equal((await stored()).title, 'Renamed');
    // Same result as the sync: a full sync afterwards finds nothing to write.
    assert.equal((await sync.sync('manual', null, { full: true })).updated, 0);
  });

  it('links interrupted work and the urgent tickets both ways, naming only tickets the reader may open', async () => {
    op.tickets.set(100, { ...wp(NEW, 'In progress'), customField47: true, customField48: '2000/9999' });
    op.tickets.set(2000, { ...fakeTicket(2000, NEW, 'In progress'), subject: 'Payroll is down' });
    await sync.sync('manual', null, { full: true });
    assert.deepEqual((await stored()).interruptedBy, ['OP-2000', 'OP-9999']);
    const interrupted = (await open()).body;
    assert.deepEqual(interrupted.interrupts, {
      by: [
        { id: 'OP-2000', title: 'Payroll is down' },
        { id: 'OP-9999', title: null },
      ],
      of: [],
    });
    const urgent = (await lead.get<Detail>('/api/work-items/OP-2000/detail')).body;
    assert.deepEqual(urgent.interrupts, { by: [], of: [{ id: 'OP-100', title: 'Ticket 100' }] });
    // The urgent ticket now belongs to someone else: a member sees its number only.
    await db.query(`UPDATE work_items SET assignee_id = 'paweena', data = data || '{"assigneeId":"paweena","currentAssigneeId":"paweena"}' WHERE id = 'OP-2000'`);
    op.down = true;
    assert.deepEqual((await open(member)).body.interrupts.by[0], { id: 'OP-2000', title: null });
  });

  it('fills the link for tickets stored before it was kept and leaves edits made in myTask alone', async () => {
    op.tickets.set(100, { ...wp(OLD, 'In progress'), customField47: true, customField48: '2000' });
    await upsertWorkItem(db, { ...(await stored()), estimateMd: 4 });
    assert.equal((await stored()).interruptedBy, undefined);
    assert.deepEqual(await sync.fillInterrupts(), { read: 1, updated: 1, errors: [] });
    assert.deepEqual([(await stored()).interruptedBy, (await stored()).estimateMd], [['OP-2000'], 4]);
    assert.deepEqual(await sync.fillInterrupts(), { read: 1, updated: 0, errors: [] });
  });

  it('keeps edits made in myTask and does not write when the ticket is not newer', async () => {
    await upsertWorkItem(db, { ...(await stored()), estimateMd: 4 });
    const before = await updatedAt();
    const { body } = await open();
    assert.deepEqual([body.ticket.estimateMd, body.ticketIsCurrent], [4, true]);
    assert.equal(await updatedAt(), before);
  });

  it('sends the drawer-only fields live and never stores or lists them', async () => {
    const { body } = await open();
    assert.deepEqual(Object.keys(body.live!).sort(), [...LIVE_KEYS].sort());
    assert.deepEqual([body.live!['solution'], body.live!['immediateId']], ['Patched postLeave', '16289']);
    const row = (await stored()) as unknown as Record<string, unknown>;
    assert.deepEqual(LIVE_KEYS.filter((key) => key in row), []);
    assert.equal(row['problemCause'], 'Hours cut as days');
  });

  it('shows the stored ticket and the last sync time when myProject cannot be used', async () => {
    op.down = true;
    const { body } = await open();
    assert.deepEqual(
      [body.ok, body.source, body.live, body.ticketIsCurrent, body.ticket.title],
      [true, 'offline', null, false, 'Ticket 100'],
    );
    assert.ok(body.lastSyncedAt);
  });

  for (const [name, skip] of [
    ['a blocked ticket', () => db.query(`INSERT INTO sync_blocklist (source, external_id, entity_type) VALUES ('openproject', '100', 'ticket')`)],
    ['a blocked project', () => db.query(`INSERT INTO sync_blocklist (source, external_id, entity_type) VALUES ('openproject', '7', 'project')`)],
    ['sync turned off', () => db.query(`UPDATE settings SET value = '{"openproject": false}' WHERE key = 'sync_sources_enabled'`)],
    ['a project turned off', () => setProjects([{ id: 7, identifier: 'demo', name: 'Demo', active: false }, { id: 8, identifier: 'other', name: 'Other', active: true }])],
    ['a project outside the chosen ones', () => setProjects([{ id: 8, identifier: 'other', name: 'Other', active: true }], ['other'])],
  ] as const) {
    it(`does not save what the sync would skip: ${name}`, async () => {
      op.tickets.set(100, { ...wp(NEW, 'In progress'), subject: 'Renamed' });
      await skip();
      try {
        const { body } = await open();
        assert.deepEqual([body.ticket.title, body.live!['solution']], ['Ticket 100', 'Patched postLeave']);
        assert.equal(body.ticketIsCurrent, false);
        assert.equal((await stored()).title, 'Ticket 100');
      } finally {
        await setProjects([]);
      }
    });
  }

  it('checks access before reading myProject and again with the new owner', async () => {
    assert.equal((await open(member)).status, 200);
    const next = wp(NEW, 'In progress');
    op.tickets.set(100, { ...next, _links: { ...next._links, assignee: { href: '/api/v3/users/11', title: 'P' } } });
    op.opened.length = 0;
    const moved = await open(member);
    assert.equal(moved.status, 403);
    assert.doesNotMatch(JSON.stringify(moved.body), /Ticket 100/);
    assert.equal(op.opened.length, 1);
    assert.equal((await open(member)).status, 403);
    assert.equal(op.opened.length, 1);
  });

  // A description copied from another ticket keeps pointing at that ticket's images.
  for (const [name, container, forMember, forAdmin] of [
    ['this ticket', 'work_packages/100', 200, 200],
    ['another ticket the reader may open', 'work_packages/101', 200, 200],
    ['a ticket of another team', 'work_packages/102', 403, 200],
    ['a ticket that is not in myTask', 'work_packages/999', 403, 403],
    ['a wiki page with the same number', 'wiki_pages/100', 403, 403],
  ] as const) {
    it(`serves an image from ${name} only to people who may see it`, async () => {
      const other = fakeTicket(102, OLD, 'In progress');
      op.tickets.set(101, fakeTicket(101, OLD, 'In progress'));
      op.tickets.set(102, { ...other, _links: { ...other._links, assignee: { href: '/api/v3/users/11', title: 'P' } } });
      await sync.sync('manual', null, { full: true });
      op.attachments.set(5, `/api/v3/${container}`);
      const read = (who: Client) => who.get<string>('/api/work-items/OP-100/attachments/5/content');
      const [asMember, asAdmin] = [await read(member), await read(lead)];
      assert.deepEqual([asMember.status, asAdmin.status], [forMember, forAdmin]);
      if (forMember === 200) assert.equal(asMember.body, 'file 5');
    });
  }

  it('tells the owner once when opening finds a ticket QA sent back', async () => {
    op.tickets.set(100, wp('2026-12-20T05:00:00Z', '*Testing in Progress'));
    await open();
    assert.equal((await stored()).workflowStatus, 'In QA');
    op.tickets.set(100, wp(NEW, 'In progress'));
    await open();
    await sync.sync('manual', null);
    const rows = await db.query<{ recipient: string }>(`SELECT * FROM notifications WHERE kind = 'qa-bounce'`);
    assert.equal(rows.length, 1);
  });

  it('scores the ticket with the same rubrics as the stored scores', async () => {
    op.tickets.set(100, { ...wp(NEW, 'Closed'), spentTime: 'PT6H' });
    op.activities.set(100, closedAt('2026-11-18T03:00:00Z'));
    const params = (await db.one<{ params: Record<string, number> }>(
      `SELECT params FROM rubric_registry WHERE rubric_id = 'RUB-TICK-STD'`,
    ))!.params;
    const setParams = (value: unknown) =>
      db.query(`UPDATE rubric_registry SET params = $1::jsonb WHERE rubric_id = 'RUB-TICK-STD'`, [JSON.stringify(value)]);
    await setParams({ ...params, ontime_weight: 40, accuracy_weight: 10, review_weight: 20, reopen_weight: 30 });
    try {
      assert.equal((await open()).body.scores.reopen, 30);
    } finally {
      await setParams(params);
    }
  });

  it('still opens the ticket when saving fails', async () => {
    await db.query(`ALTER TABLE work_items ADD CONSTRAINT tmp_no_save CHECK (data->>'title' <> 'Renamed') NOT VALID`);
    try {
      op.tickets.set(100, { ...wp(NEW, 'In progress'), subject: 'Renamed' });
      const { status, body } = await open();
      assert.deepEqual([status, body.ok, body.ticketIsCurrent, body.ticket.title], [200, true, false, 'Ticket 100']);
    } finally {
      await db.query('ALTER TABLE work_items DROP CONSTRAINT tmp_no_save');
    }
  });

  it('removes the drawer-only fields from stored tickets without marking them edited', async () => {
    const old = { ...(await stored()), solution: 'x', testFailTypes: ['Logic'], immediateId: null, opUnitTest: 'ok' };
    await db.query(`UPDATE work_items SET data = $1::jsonb WHERE op_id = 100`, [JSON.stringify(old)]);
    const before = await updatedAt();
    await db.query(
      readFileSync(resolve(__dirname, '../../../../migrations/038_drop_drawer_only_fields.sql'), 'utf8'),
    );
    const row = (await stored()) as unknown as Record<string, unknown>;
    assert.deepEqual(LIVE_KEYS.filter((key) => key in row), []);
    assert.equal(row['problemCause'], 'Hours cut as days');
    assert.equal(await updatedAt(), before);
  });

  it('hides a password written in logged time, as the ticket itself does', async () => {
    op.timeEntries.push({
      id: 1,
      spentOn: '2026-12-21',
      hours: 'PT1H',
      comment: { raw: 'login test\nPassword: hunter2' },
      _links: { user: { href: '/api/v3/users/10' }, workPackage: { href: '/api/v3/work_packages/100' } },
    });
    try {
      const res = await lead.get<{ items: { comment: string }[] }>(
        '/api/time-entries?from=2026-12-21&to=2026-12-25',
      );
      assert.equal(res.body.items.length, 1);
      assert.match(res.body.items[0]!.comment, /login test/);
      assert.doesNotMatch(res.body.items[0]!.comment, /hunter2/);
    } finally {
      op.timeEntries.length = 0;
    }
  });

  it('gives the logged hours of one person alone, to people who may open that person’s page', async () => {
    const entry = (id: number, user: number, spentOn: string) => ({
      id,
      spentOn,
      hours: 'PT2H',
      _links: { user: { href: `/api/v3/users/${user}` }, workPackage: { href: '/api/v3/work_packages/100' } },
    });
    op.timeEntries.push(entry(1, 10, '2026-12-01'), entry(2, 11, '2026-12-01'));
    op.timeEntryCalls.length = 0;
    const month = 'from=2026-11-30&to=2027-01-03&git=0';
    const read = (who: Client, personId: string) =>
      who.get<{ source: string; rows: { personId: string; totalHours: number; days: { date: string; hours: number; ticketIds: string[] }[] }[] }>(
        `/api/team-time?${month}&personId=${personId}`,
      );
    try {
      const { body } = await read(lead, 'nakarin');
      assert.deepEqual([body.source, body.rows.map((r) => [r.personId, r.totalHours])], ['live', [['nakarin', 2]]]);
      assert.deepEqual(body.rows[0]!.days.find((d) => d.date === '2026-12-01')!.ticketIds, ['OP-100']);
      assert.equal(op.timeEntryCalls.length, 1);
      assert.match(op.timeEntryCalls[0]!, /"user":\{"operator":"=","values":\["10"\]\}/, 'asks myProject for that person only');

      assert.deepEqual((await read(member, 'nakarin')).body.rows.map((r) => r.personId), ['nakarin']);
      assert.equal((await read(member, 'paweena')).status, 403);
      const outside = new Client();
      await outside.login('watchara');
      assert.equal((await read(outside, 'nakarin')).status, 403, 'a lead of another department');
    } finally {
      op.timeEntries.length = 0;
    }
  });

  // Last: the API stops calling myProject for a while after this many failures.
  it('shows the stored ticket before the browser gives up when myProject does not answer', async () => {
    op.hang = true;
    try {
      const started = Date.now();
      const { body } = await open();
      assert.deepEqual([body.source, body.ticketIsCurrent, body.ticket.title], ['offline', false, 'Ticket 100']);
      assert.ok(body.lastSyncedAt);
      assert.ok(Date.now() - started < 20_000, `took ${Date.now() - started} ms`);
    } finally {
      op.hang = false;
    }
  });
});
