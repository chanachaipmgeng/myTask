import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, beforeEach, describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { OpFieldsSaveResponse } from '../../../shared/domain/op-fields';
import type { TicketAssigneeResponse, TicketAssigneeSaveResponse } from '../../../shared/domain/ticket-owner';
import { readConfig } from '../../src/config';
import { getWorkItem } from '../../src/data/work-items.repo';
import { Db } from '../../src/db/db.service';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { FakeOpenProject, fakeTicket, startFakeOpenProject } from './fake-openproject';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

/** nakarin does the ticket, chanachai reviews it, natthaphat tests it from a team that may not open it in myTask. */
const ACCOUNT = { nakarin: 10, chanachai: 12, natthaphat: 13, natthana: 14, sawit: 15 };

describe('e2e: changing who holds a ticket', () => {
  let api: ChildProcess | undefined;
  let op: FakeOpenProject;
  let db: Db;
  let sync: OpenProjectSyncService;
  const developer = new Client();
  const tester = new Client();
  const colleague = new Client();
  const outsider = new Client();
  const head = new Client();

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    op = await startFakeOpenProject();
    const env = { OPENPROJECT_URL: op.url, OPENPROJECT_API_TOKEN: 'test', OPENPROJECT_WRITEBACK: 'true' };
    api = await startApi(url, env);
    const config = readConfig({ DATABASE_URL: url, ...env });
    db = new Db(config);
    sync = new OpenProjectSyncService(db, config, new SchedulerRegistry());
    for (const [person, id] of Object.entries(ACCOUNT)) {
      await db.query('UPDATE people SET openproject_user_id = $2 WHERE id = $1', [person, id]);
    }
    // Everybody except sawit is a member of the project in myProject.
    op.members.push(
      ...Object.entries(ACCOUNT)
        .filter(([person]) => person !== 'sawit')
        .map(([name, id]) => ({ id, name })),
    );
    await developer.login('nakarin');
    await tester.login('natthaphat');
    await colleague.login('natthana');
    await outsider.login('sawit');
    await head.login('chanachai');
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
    await op?.close();
  });

  const given = async (holder: keyof typeof ACCOUNT, programmer: keyof typeof ACCOUNT | null = 'nakarin') => {
    await db.query(`DELETE FROM work_items WHERE source = 'openproject'`);
    const base = fakeTicket(100, '2026-12-20T03:00:00Z', 'In progress');
    op.tickets.set(100, {
      ...base,
      _links: {
        ...base._links,
        type: { href: '/api/v3/types/1', title: 'DEV-Bugs Fix' },
        assignee: { href: `/api/v3/users/${ACCOUNT[holder]}`, title: holder },
        customField42: programmer ? { href: `/api/v3/users/${ACCOUNT[programmer]}`, title: programmer } : { href: null },
      },
    });
    await sync.sync('manual', null, { full: true });
    op.written.length = 0;
  };
  beforeEach(() => given('nakarin'));

  const read = (who: Client) => who.get<TicketAssigneeResponse>('/api/work-items/OP-100/assignee');
  const give = (who: Client, opUserId: unknown) =>
    who.post<TicketAssigneeSaveResponse>('/api/work-items/OP-100/assignee', { opUserId });
  const owners = async () => {
    const t = await getWorkItem(db, 'OP-100');
    return [t?.currentAssigneeId, t?.programmerId, t?.assigneeId];
  };
  const patches = () => op.written.filter((w) => w.path === '/api/v3/work_packages/100').map((w) => w.body['_links']);

  it('lets the developer hand the ticket to the reviewer and keeps the score with the developer', async () => {
    const { body } = await read(developer);
    assert.deepEqual(
      [body.ok, body.writeback, body.currentId, body.scoreFollows, body.people.map((p) => p.name)],
      [true, true, ACCOUNT.nakarin, false, ['chanachai', 'nakarin', 'natthana', 'natthaphat']],
    );
    const saved = await give(developer, ACCOUNT.chanachai);
    assert.deepEqual([saved.status, saved.body.ok, saved.body.assigneeName], [201, true, 'chanachai'], JSON.stringify(saved.body));
    assert.deepEqual(patches(), [{ assignee: { href: `/api/v3/users/${ACCOUNT.chanachai}` } }]);
    assert.deepEqual(await owners(), ['chanachai', 'nakarin', 'nakarin']);
    const note = JSON.stringify(op.written.find((w) => w.path.endsWith('/activities'))?.body);
    assert.match(note, /Assignee เป็น chanachai/);
  });

  it('lets a tester from another team send back a ticket they hold but may not open', async () => {
    await given('natthaphat');
    assert.equal((await tester.get('/api/work-items/OP-100/detail')).status, 403);
    assert.equal((await read(tester)).body.ok, true);
    assert.equal((await give(tester, ACCOUNT.nakarin)).body.ok, true);
    assert.deepEqual(await owners(), ['nakarin', 'nakarin', 'nakarin']);
    // No longer theirs to pass on.
    assert.equal((await give(tester, ACCOUNT.chanachai)).status, 403);
    assert.equal((await read(tester)).status, 403);
  });

  it('is open to a colleague only when they are in the project on myProject', async () => {
    assert.equal((await give(colleague, ACCOUNT.chanachai)).body.ok, true);
    op.written.length = 0;
    const seen = (await read(outsider)).body;
    assert.deepEqual([seen.ok, seen.people], [false, []]);
    assert.match(seen.message ?? '', /สมาชิก/);
    assert.equal((await give(outsider, ACCOUNT.natthana)).body.ok, false);
    assert.deepEqual(patches(), []);
  });

  it('refuses someone outside the project, the person who has it already and bad ids', async () => {
    assert.equal((await give(head, ACCOUNT.sawit)).body.ok, false);
    assert.match((await give(head, ACCOUNT.nakarin)).body.message ?? '', /ถือใบนี้อยู่แล้ว/);
    assert.equal((await give(head, 'abc')).status, 400);
    assert.equal((await give(head, null)).status, 400);
    assert.deepEqual(patches(), []);
  });

  it('says when the score would go with the ticket because nobody is named as Programmer', async () => {
    await given('chanachai', null);
    assert.equal((await read(head)).body.scoreFollows, true);
    assert.equal((await give(head, ACCOUNT.nakarin)).body.ok, true);
    assert.deepEqual(await owners(), ['nakarin', undefined, 'nakarin']);
  });

  it('keeps Programmer for heads', async () => {
    const edit = (edits: unknown) => developer.request<OpFieldsSaveResponse>('PATCH', '/api/work-items/OP-100/op-fields', { edits });
    assert.equal((await edit({ programmer: ACCOUNT.natthana })).body.ok, false);
    assert.deepEqual(patches(), []);
    assert.equal((await edit({ assignee: ACCOUNT.chanachai })).body.ok, true);
    assert.deepEqual(await owners(), ['chanachai', 'nakarin', 'nakarin']);
  });
});
