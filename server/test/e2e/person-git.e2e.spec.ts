import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { shiftIsoDay } from '../../../shared/domain/work-views';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { readConfig } from '../../src/config';
import { Db } from '../../src/db/db.service';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

interface PersonGit {
  events: { id: string; createdAt: string; detail: string }[];
  source: string;
  message?: string;
}

/**
 * The person's Git tab and the ticket drawer read the same GitLab events as the heatmap. Both used to
 * keep only the newest 80, so a busy day hid the rest of the 90 days (and today was left out).
 */
describe('e2e: Git activity of one person', () => {
  let api: ChildProcess | undefined;
  let gitlab: Server;
  let db: Db;
  let eventCalls = 0;
  const today = todayInBangkok();
  const lead = new Client();

  /** One push a day for 40 days up to today, plus 150 on one busy day; the push 30 days ago names OP-4242. */
  const pushes = [
    ...Array.from({ length: 5 }, (_, i) => ({ day: shiftIsoDay(today, -i), title: `recent ${i}` })),
    ...Array.from({ length: 150 }, (_, i) => ({ day: shiftIsoDay(today, -5), title: `busy ${i}` })),
    ...Array.from({ length: 35 }, (_, i) => ({
      day: shiftIsoDay(today, -(i + 5)),
      title: i === 25 ? 'fix: OP-4242 rounding' : `older ${i}`,
    })),
  ].map((push, i) => ({
    id: 10_000 - i,
    action_name: 'pushed to',
    created_at: `${push.day}T05:00:00.000Z`,
    project_id: 1,
    push_data: { commit_count: 1, action: 'pushed', ref_type: 'branch', ref: `work-${i}`, commit_title: push.title },
  }));

  before(async () => {
    gitlab = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://gitlab.test');
      const send = (body: unknown, headers: Record<string, string> = {}) =>
        res.writeHead(200, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
      if (url.pathname === '/api/v4/users') return send([{ id: 7, username: 'nakarin.t' }]);
      if (url.pathname !== '/api/v4/users/7/events') return send(url.pathname === '/api/v4/user' ? { id: 1 } : []);
      eventCalls += 1;
      const size = Number(url.searchParams.get('per_page') ?? 20);
      const page = Number(url.searchParams.get('page') ?? 1);
      const from = url.searchParams.get('after') ?? '';
      const to = url.searchParams.get('before') ?? '9999';
      // GitLab leaves out both the `after` and the `before` day.
      const inRange = pushes.filter((p) => p.created_at.slice(0, 10) > from && p.created_at.slice(0, 10) < to);
      const next = page * size < inRange.length ? String(page + 1) : '';
      return send(inRange.slice((page - 1) * size, page * size), { 'x-next-page': next });
    });
    await new Promise<void>((done) => gitlab.listen(0, '127.0.0.1', () => done()));
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url, {
      GITLAB_URL: `http://127.0.0.1:${(gitlab.address() as AddressInfo).port}`,
      GITLAB_API_TOKEN: 'test',
      GITLAB_EVENTS_SYNC_CRON: '',
    });
    db = new Db(readConfig({ DATABASE_URL: url }));
    await db.query(`UPDATE people SET gitlab_username = 'nakarin.t' WHERE id = 'nakarin'`);
    await lead.login('chanachai');
  });

  after(async () => {
    await stopApi(api);
    await db?.onModuleDestroy();
    await new Promise<void>((done) => gitlab.close(() => done()));
  });

  it('lists every activity of the period, today included', async () => {
    const res = await lead.get<PersonGit>('/api/integrations/gitlab/person/nakarin?days=90');
    assert.equal(res.status, 200);
    assert.equal(res.body.message, undefined);
    assert.equal(res.body.source, 'live');
    assert.equal(res.body.events.length, 190);
    assert.equal(res.body.events[0]!.createdAt.slice(0, 10), today);
  });

  it('answers the next request from the stored copy', async () => {
    const calls = eventCalls;
    const res = await lead.get<PersonGit>('/api/integrations/gitlab/person/nakarin?days=60');
    assert.equal(res.body.events.length, 190);
    assert.equal(eventCalls, calls);
  });

  it('finds an older activity of a ticket behind the newest ones', async () => {
    const res = await lead.get<PersonGit>('/api/integrations/gitlab/person/nakarin?days=90&ticketId=OP-4242');
    assert.deepEqual(res.body.events.map((event) => event.detail), ['fix: OP-4242 rounding']);
  });
});
