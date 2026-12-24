import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { Ticket } from '../../../shared/domain/models';
import type { HeldTicketsResponse } from '../../../shared/domain/ticket-owner';
import { readConfig } from '../../src/config';
import { getWorkItem, upsertWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

/** Support opens a ticket, a head hands it out, the developer passes it on to be tested by another department. */
describe('e2e: who does a ticket and who holds it', () => {
  let api: ChildProcess | undefined;
  let db: Db;
  const admin = new Client();
  const developer = new Client();
  const tester = new Client();
  const lead = new Client();
  const colleague = new Client();

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url, { OPENPROJECT_URL: 'http://op.test', OPENPROJECT_API_TOKEN: 'test', OPENPROJECT_WRITEBACK: 'false' });
    db = new Db(readConfig({ DATABASE_URL: url }));
    await admin.login('chanachai');
    await developer.login('nakarin');
    await tester.login('natthaphat');
    await lead.login('watchara');
    await colleague.login('itsara');
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
  });

  const add = async (opId: number, over: Partial<Ticket>) => {
    const like = (await admin.get<{ rows?: Ticket[]; tickets?: Ticket[] }>('/api/bootstrap')).body.tickets![0]!;
    await upsertWorkItem(db, {
      ...like,
      id: `OP-${opId}`,
      opId,
      source: 'openproject',
      title: `Ticket ${opId}`,
      opType: 'DEV-Bugs Fix',
      opStatus: 'Open',
      opProject: 'Demo',
      workflowStatus: 'Backlog',
      closed: false,
      closedOn: null,
      assigneeId: '',
      programmerId: undefined,
      currentAssigneeId: undefined,
      ...over,
    });
  };
  const owners = (t: Ticket | null | undefined) => [t?.assigneeId, t?.programmerId ?? '', t?.currentAssigneeId ?? ''];

  it('handing out a development ticket names the Programmer, and undo clears it again', async () => {
    await add(9001, {});
    const given = await admin.post<{ ok: boolean; ticket: Ticket }>('/api/work-items/OP-9001/assign', { assigneeId: 'nakarin' });
    assert.equal(given.body.ok, true, JSON.stringify(given.body));
    assert.deepEqual(owners(await getWorkItem(db, 'OP-9001')), ['nakarin', 'nakarin', 'nakarin']);
    const undone = await admin.post<{ ok: boolean }>('/api/work-items/OP-9001/unassign', { expectedAssigneeId: 'nakarin' });
    assert.equal(undone.body.ok, true, JSON.stringify(undone.body));
    assert.deepEqual(owners(await getWorkItem(db, 'OP-9001')), ['', '', '']);
  });

  it('other types get an assignee only', async () => {
    await add(9002, { opType: 'CS-Service Request' });
    await admin.post('/api/work-items/OP-9002/assign', { assigneeId: 'nakarin' });
    assert.deepEqual(owners(await getWorkItem(db, 'OP-9002')), ['nakarin', '', 'nakarin']);
  });

  it('lists the tickets a tester holds, ready ones first, even when the work belongs to a team they may not open', async () => {
    const passedOn = { assigneeId: 'nakarin', programmerId: 'nakarin', currentAssigneeId: 'natthaphat' };
    await add(9010, { ...passedOn, workflowStatus: 'In Progress', opStatus: 'Work in Progress', dueOn: '2026-12-01' });
    await add(9011, { ...passedOn, workflowStatus: 'Ready for QA', opStatus: '*Developed', dueOn: '2026-12-20' });
    await add(9012, { ...passedOn, workflowStatus: 'Done', opStatus: 'Completed/Closed', closed: true, closedOn: '2026-12-20' });
    await add(9013, { assigneeId: 'natthaphat', programmerId: 'natthaphat', currentAssigneeId: 'natthaphat' });

    const { status, body } = await tester.get<HeldTicketsResponse>('/api/work-items/held');
    assert.equal(status, 200);
    assert.equal(body.total, 2);
    assert.deepEqual(body.rows.map((r) => r.id), ['OP-9011', 'OP-9010']);
    assert.equal(body.rows[0]!.canOpen, false);
    assert.equal((await tester.get('/api/work-items/OP-9011/detail')).status, 403);
    assert.deepEqual(
      [body.rows[0]!.status, body.rows[0]!.ownerId, body.rows[0]!.dueOn, body.rows[0]!.opUrl],
      ['*Developed', 'nakarin', '2026-12-20', 'http://op.test/work_packages/9011'],
    );
    assert.deepEqual(Object.keys(body.rows[0]!).sort(), ['canOpen', 'dueOn', 'id', 'opUrl', 'ownerId', 'ownerName', 'stage', 'status', 'title']);
  });

  it('without a person it is the caller’s own list', async () => {
    assert.deepEqual((await developer.get<HeldTicketsResponse>('/api/work-items/held')).body, { total: 0, rows: [] });
    assert.equal((await new Client().get('/api/work-items/held')).status, 401);
  });

  it('a lead sees the list of a person on their team, the same rows that person sees', async () => {
    const own = await tester.get<HeldTicketsResponse>('/api/work-items/held');
    const seen = await lead.get<HeldTicketsResponse>('/api/work-items/held?personId=natthaphat');
    assert.equal(seen.status, 200);
    assert.deepEqual(seen.body.rows.map((r) => r.id), own.body.rows.map((r) => r.id));
    assert.equal(seen.body.total, 2);
    // Opening a ticket still follows the lead's own teams.
    assert.equal(seen.body.rows[0]!.canOpen, false);
  });

  it('refuses the list of a person the caller may not open', async () => {
    assert.equal((await lead.get('/api/work-items/held?personId=nakarin')).status, 403);
    // A member opens only their own, a colleague of the same team included.
    assert.equal((await colleague.get('/api/work-items/held?personId=natthaphat')).status, 403);
    assert.equal((await tester.get('/api/work-items/held?personId=natthaphat')).status, 200);
  });
});
