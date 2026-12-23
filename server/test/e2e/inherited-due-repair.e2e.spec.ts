import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Ticket } from '../../../shared/domain/models';
import { readConfig } from '../../src/config';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { migrateWithUrl } from '../../src/db/migrate';
import { repairInheritedDueDates } from '../../src/integrations/openproject/inherited-due-repair';
import { OpenProjectClient } from '../../src/integrations/openproject/openproject.client';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, closedAt, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { resetDatabase, testDatabaseUrl } from './harness';

const INHERITED = '2025-05-28';
const POLICY = '2026-12-18';

describe('e2e: repairing first due dates taken over from a parent ticket', () => {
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

  /** Closed tickets as the old sync left them: first due on the parent's date, 81 weeks late. */
  const seed = async (ids: number[]) => {
    for (const id of ids) {
      op.tickets.set(id, {
        ...fakeTicket(id, '2026-12-18T03:00:00Z', 'Closed'),
        dueDate: INHERITED,
        createdAt: '2026-12-08T03:00:00Z',
        customField185: POLICY,
        customField44: '2026-12-17',
      });
      op.activities.set(id, closedAt('2026-12-18T03:00:00Z'));
    }
    await sync.sync('manual', null, { full: true });
    for (const id of ids) await edit(id, { firstDueOn: INHERITED, dueOn: INHERITED, weekOffset: 81 });
  };
  const stored = async (id: number) => (await getWorkItem(db, `OP-${id}`))!;
  const edit = async (id: number, over: Partial<Ticket>) => upsertWorkItem(db, { ...(await stored(id)), ...over });
  const shifts = () =>
    db.query<{ ticket_id: string; from: string; to: string; status: string; approved_by: string }>(
      `SELECT ticket_id, previous_first_due_on::text AS from, new_first_due_on::text AS to, status, approved_by
       FROM ticket_due_shifts ORDER BY ticket_id`,
    );
  /** The audit log is append-only, so each test looks at what it added. */
  const audits = () =>
    db.query<{ target: string; actor_id: string }>(
      `SELECT target, actor_id FROM audit_log WHERE action = 'work_item.first_due_repair' ORDER BY id`,
    );
  const run = (over: Partial<Parameters<typeof repairInheritedDueDates>[2]> = {}) =>
    repairInheritedDueDates(db, client, { closedFrom: '2026-01-01', only: null, apply: true, approvedBy: 'approver', ...over });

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
    assert.deepEqual(
      dry.fixes.map((f) => [f.ticketId, f.openedOn, f.from, f.to, f.weekOffsetFrom, f.weekOffsetTo]),
      [['OP-100', '2026-12-08', INHERITED, POLICY, 81, 0]],
    );
    assert.equal(dry.applied, 0);
    assert.deepEqual(await stored(100), before);
    assert.deepEqual(await shifts(), []);
  });

  it('apply moves the first due date to the Policy Date as an approved shift, once, with an audit entry', async () => {
    await seed([100]);
    const before = await stored(100);
    const logged = (await audits()).length;
    assert.equal((await run()).applied, 1);
    assert.deepEqual(await stored(100), {
      ...before,
      firstDueOn: POLICY,
      dueOn: POLICY,
      originalFirstDueOn: INHERITED,
      weekOffset: 0,
    });
    assert.deepEqual(await shifts(), [
      { ticket_id: 'OP-100', from: INHERITED, to: POLICY, status: 'APPROVED', approved_by: 'approver' },
    ]);
    assert.deepEqual((await audits()).slice(logged), [{ target: 'OP-100', actor_id: 'approver' }]);
    const again = await run();
    assert.deepEqual([again.fixes.length, again.applied, (await shifts()).length], [0, 0, 1]);
  });

  it('leaves the ticket exactly as a later full sync would store it', async () => {
    await seed([100]);
    await run();
    const full = await sync.sync('manual', null, { full: true });
    assert.deepEqual([full.updated, full.unchanged], [0, 1]);
  });

  it('only touches the tickets it was given', async () => {
    await seed([100, 101]);
    const res = await run({ only: ['OP-101'] });
    assert.deepEqual([res.checked, res.applied], [1, 1]);
    assert.deepEqual([(await stored(100)).firstDueOn, (await stored(101)).firstDueOn], [INHERITED, POLICY]);
  });

  it('leaves a due date alone that was real, or that has no typed Policy Date to go by', async () => {
    await seed([100, 101, 102, 103]);
    op.tickets.get(100)!.createdAt = '2025-05-20T03:00:00Z'; // opened before it was due
    await edit(101, { policyDate: '2026-12-01' }); // the Policy Date is before the opening day too
    await edit(102, { slaAutoFilled: { policy: true } }); // worked out by myTask, not promised by anyone
    await edit(103, { closed: false, closedOn: null }); // not scored yet
    assert.deepEqual([(await run()).applied, (await shifts()).length], [0, 0]);
  });

  it('moves open tickets only when asked to, and they stay as a later full sync would store them', async () => {
    await seed([100, 101]);
    for (const id of [100, 101]) {
      op.tickets.set(id, { ...op.tickets.get(id)!, _links: { ...op.tickets.get(id)!._links, status: { href: '/api/v3/statuses/2', title: 'In progress' } } });
      await edit(id, { closed: false, closedOn: null, workflowStatus: 'In Progress', opStatus: 'In progress', dodPassed: false });
    }
    // 101 has not been sent yet.
    op.tickets.get(101)!['customField44'] = null;
    await edit(101, { devDeliveredOn: undefined, replyDate: null, weekOffset: 0 });
    assert.equal((await run()).checked, 0);
    const res = await run({ withOpen: true });
    assert.deepEqual(res.fixes.map((f) => [f.ticketId, f.weekOffsetFrom, f.weekOffsetTo]), [['OP-100', 81, 0], ['OP-101', 0, 0]]);
    assert.deepEqual([(await stored(100)).firstDueOn, (await stored(100)).dueOn, (await stored(100)).closed], [POLICY, POLICY, false]);
    assert.equal((await stored(101)).firstDueOn, POLICY);
    assert.equal((await sync.sync('manual', null, { full: true })).updated, 0);
  });

  it('keeps a first due date someone has already approved', async () => {
    await seed([100]);
    await db.query(
      `INSERT INTO ticket_due_shifts (id, ticket_id, previous_first_due_on, new_first_due_on, shift_days, reason, status)
       VALUES ('s1', 'OP-100', '2025-05-20', $1, 6, 'agreed', 'APPROVED')`,
      [INHERITED],
    );
    assert.equal((await run()).applied, 0);
    assert.equal((await stored(100)).firstDueOn, INHERITED);
  });

  it('keeps a lateness that does not come from these dates', async () => {
    await seed([100]);
    await edit(100, { weekOffset: 2 });
    await run();
    assert.deepEqual([(await stored(100)).firstDueOn, (await stored(100)).weekOffset], [POLICY, 2]);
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
      assert.equal((await stored(100)).firstDueOn, INHERITED);
    });
  }

  it('goes on when one ticket cannot be read, and skips one that changed meanwhile', async () => {
    await seed([100, 101, 102]);
    op.tickets.delete(101);
    const racing = {
      readWorkPackages: async (...args: Parameters<OpenProjectClient['readWorkPackages']>) => {
        const unread = await client.readWorkPackages(...args);
        await edit(102, { policyDate: '2026-12-25' });
        return unread;
      },
    } as unknown as OpenProjectClient;
    const res = await repairInheritedDueDates(db, racing, {
      closedFrom: '2026-01-01',
      only: null,
      apply: true,
      approvedBy: 'approver',
    });
    assert.deepEqual([res.failed, res.applied], [['OP-101'], 1]);
    assert.deepEqual([(await stored(100)).firstDueOn, (await stored(102)).firstDueOn], [POLICY, INHERITED]);
  });
});
