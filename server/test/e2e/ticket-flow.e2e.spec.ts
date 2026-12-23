import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Ticket } from '../../../shared/domain/models';
import { readConfig } from '../../src/config';
import { getWorkItem } from '../../src/data/work-items.repo';
import { upsertLeave } from '../../src/data/multi-team.repo';
import { Db } from '../../src/db/db.service';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

interface Detail {
  ticket: Ticket;
  scores: { week: number; accuracy: number; review: number; reopen: number; total: number | null };
  interrupts: { by: { id: string }[]; of: { id: string }[] };
}

/**
 * One piece of work from start to score, the way it runs with writeback off: people work in myProject,
 * the sync brings it in, and only the urgent-work pause and the branch are made in myTask.
 *
 * Due Tue 8 Dec 2026. Wed 9 Dec the developer is on leave, Thu 10 Dec is a company holiday.
 */
describe('e2e: a ticket from start to score, interrupted by urgent work', () => {
  let api: ChildProcess | undefined;
  let op: FakeOpenProject;
  let gitlab: Server;
  let db: Db;
  let sync: OpenProjectSyncService;
  const admin = new Client();
  const member = new Client();
  const created: string[] = [];

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    op = await startFakeOpenProject();
    gitlab = createServer((req, res) => {
      const at = new URL(req.url ?? '/', 'http://gitlab.test');
      const send = (status: number, body: unknown) =>
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      if (at.pathname === '/api/v4/projects/48') {
        return send(200, { id: 48, name: 'ess', path_with_namespace: 'hr/ess', default_branch: 'main', web_url: 'http://git/hr/ess' });
      }
      if (req.method === 'POST' && at.pathname === '/api/v4/projects/48/repository/branches') {
        const branch = at.searchParams.get('branch')!;
        if (created.includes(branch)) return send(400, { message: 'Branch already exists' });
        created.push(branch);
        return send(201, { name: branch, web_url: `http://git/hr/ess/-/tree/${branch}`, commit: { short_id: 'abc123', title: 'init' } });
      }
      return send(200, []);
    });
    await new Promise<void>((done) => gitlab.listen(0, '127.0.0.1', () => done()));
    const env = {
      OPENPROJECT_URL: op.url,
      OPENPROJECT_API_TOKEN: 'test',
      OPENPROJECT_WRITEBACK: 'false',
      GITLAB_URL: `http://127.0.0.1:${(gitlab.address() as AddressInfo).port}`,
      GITLAB_API_TOKEN: 'test',
      GITLAB_EVENTS_SYNC_CRON: '',
    };
    api = await startApi(url, env);
    const config = readConfig({ DATABASE_URL: url, ...env });
    db = new Db(config);
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    await db.query(`UPDATE people SET openproject_user_id = 10 WHERE id = 'nakarin'`);
    await db.query(`DELETE FROM employee_leaves WHERE user_id = 'nakarin'`);
    await admin.login('chanachai');
    await member.login('nakarin');
    const holiday = await admin.post<{ ok?: boolean; message?: string }>('/api/holidays', { date: '2026-12-10', nameTh: 'วันรัฐธรรมนูญ' });
    assert.ok(holiday.status < 300 || /มี/.test(String(holiday.body?.message)), JSON.stringify(holiday.body));
    await upsertLeave(db, { id: 'lv-1', userId: 'nakarin', leaveDate: '2026-12-09', leaveType: 'VACATION', deductMd: 1 });
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
    await op?.close();
    await new Promise<void>((done) => gitlab.close(() => done()));
  });

  const wp = (id: number, updatedAt: string, status: string, extra: Record<string, unknown> = {}) => ({
    ...fakeTicket(id, updatedAt, status as 'Closed'),
    dueDate: '2026-12-08',
    startDate: '2026-12-02',
    ...extra,
  });
  const history = (...steps: [string, string, string][]) =>
    steps.map(([at, from, to]) => ({ createdAt: at, details: [{ raw: `Status changed from ${from} to ${to}` }] }));
  const pull = async () => {
    const result = await sync.sync('manual', null, { full: false });
    assert.deepEqual(result.errors, []);
  };
  const stored = async (id: number) => (await getWorkItem(db, `OP-${id}`))!;
  const detail = async (id: number, who = admin) => (await who.get<Detail>(`/api/work-items/OP-${id}/detail`)).body;

  it('1. work in progress comes in from myProject', async () => {
    for (const id of [73001, 73002]) op.tickets.set(id, wp(id, '2026-12-02T03:00:00Z', 'In progress'));
    op.tickets.set(73900, { ...wp(73900, '2026-12-07T03:00:00Z', 'In progress'), estimatedTime: 'PT12H' });
    await pull();
    const t = await stored(73001);
    assert.deepEqual([t.firstDueOn, t.workflowStatus, t.assigneeId, t.estimateMd], ['2026-12-08', 'In Progress', 'nakarin', 1]);
  });

  it('2. the urgent ticket finds the work in progress and pauses it, skipping leave and holiday', async () => {
    const found = await admin.post<{ activeTickets: Ticket[] }>('/api/work-items/md-mandate/detect-wip', {
      assigneeId: 'nakarin',
      excludeTicketId: 'OP-73900',
    });
    const ids = found.body.activeTickets.map((t) => t.id);
    assert.ok(ids.includes('OP-73001') && !ids.includes('OP-73900'), ids.join());
    const shifted = await admin.post<{ ok: boolean }>('/api/work-items/md-mandate/shift', {
      mdTicketId: 'OP-73900',
      targetTicketIds: ['OP-73001'],
      shiftDays: 2,
    });
    assert.equal(shifted.body.ok, true);
    const t = await stored(73001);
    // Tue 8 → (9 leave, 10 holiday) → Fri 11 → Mon 14.
    assert.deepEqual([t.firstDueOn, t.originalFirstDueOn, t.isPaused, t.pausedByTicketId], ['2026-12-14', '2026-12-08', true, 'OP-73900']);
  });

  it('3. the developer makes the branch from the ticket; the team name with a date works too', async () => {
    const make = (ticketId: string, branchName?: string) =>
      member.post<{ ok: boolean; branchName?: string; message?: string }>('/api/integrations/gitlab/create-branch-from-ticket', {
        ticketId,
        gitlabProjectIds: ['48'],
        branchName,
      });
    assert.equal((await make('OP-73001')).body.ok, true);
    assert.equal((await make('OP-73001', 'FEATURE/20261202-73001V2')).body.ok, true);
    assert.equal((await make('OP-73001', 'FEATURE/20261202-73002')).body.ok, false);
    assert.equal(created.length, 2);
    const rows = await db.query<{ ticket_id: string }>('SELECT ticket_id FROM git_branches');
    assert.deepEqual(rows.map((r) => r.ticket_id), ['OP-73001', 'OP-73001']);
  });

  it('4. time logged in myProject arrives although the ticket itself did not change, and the pause stays', async () => {
    for (const id of [73001, 73002]) op.tickets.set(id, { ...op.tickets.get(id)!, spentTime: 'PT6H' });
    await pull();
    const t = await stored(73001);
    assert.deepEqual([t.actualMd, t.isPaused, t.firstDueOn], [1, true, '2026-12-14']);
  });

  it('5. the first delivery sets the delivery day and lifts the pause', async () => {
    for (const id of [73001, 73002]) {
      op.tickets.set(id, wp(id, '2026-12-15T03:00:00Z', '*Developed', { spentTime: 'PT6H' }));
      op.activities.set(id, history(['2026-12-15T03:00:00Z', 'In progress', '*Developed']));
    }
    await pull();
    const t = await stored(73001);
    assert.deepEqual(
      [t.readyForQaAt?.slice(0, 10), t.workflowStatus, t.isPaused, t.pausedDays, t.firstDueOn],
      ['2026-12-15', 'Ready for QA', false, 2, '2026-12-14'],
    );
  });

  it('6. closing a week later scores the delivery day, and only the paused ticket keeps its on-time points', async () => {
    for (const id of [73001, 73002]) {
      op.tickets.set(
        id,
        wp(id, '2026-12-22T03:00:00Z', 'Closed', { spentTime: 'PT6H', customField47: true, customField48: '73900' }),
      );
      op.activities.set(
        id,
        history(['2026-12-15T03:00:00Z', 'In progress', '*Developed'], ['2026-12-22T03:00:00Z', '*Developed', 'Closed']),
      );
    }
    await pull();
    const paused = await detail(73001);
    const notPaused = await detail(73002);
    assert.deepEqual([paused.ticket.closedOn, paused.ticket.weekOffset], ['2026-12-22', 0]);
    assert.deepEqual([notPaused.ticket.closedOn, notPaused.ticket.weekOffset], ['2026-12-22', 1]);
    assert.deepEqual([paused.scores.week, paused.scores.total], [40, 100]);
    assert.deepEqual([notPaused.scores.week, notPaused.scores.total], [20, 80]);
  });

  it('7. myProject says who interrupted whom, and a review can still give the points back', async () => {
    assert.deepEqual((await detail(73002)).interrupts.by.map((t) => t.id), ['OP-73900']);
    assert.deepEqual((await detail(73900)).interrupts.of.map((t) => t.id).sort(), ['OP-73001', 'OP-73002']);
    const asked = await member.post<{ ok: boolean; dispute: { id: string } }>('/api/v2/disputes', {
      ticketId: 'OP-73002',
      requestedFlag: 'BLK',
      reason: 'ถูกงานด่วนแทรก: OP-73900',
      opinionStars: 2,
    });
    assert.equal(asked.body.ok, true, JSON.stringify(asked.body));
    const approved = await admin.request<{ ok: boolean }>('PATCH', `/api/v2/disputes/${asked.body.dispute.id}/resolve`, { status: 'APPROVED' });
    assert.equal(approved.body.ok, true, JSON.stringify(approved.body));
    // The next sync must not take the points away again.
    op.tickets.set(73002, { ...op.tickets.get(73002)!, updatedAt: '2026-12-22T05:00:00Z' });
    await pull();
    assert.equal((await detail(73002)).scores.total, 100);
  });
});
