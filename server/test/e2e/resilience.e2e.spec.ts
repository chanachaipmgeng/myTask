import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { BASE, Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

/**
 * Teams outbox + GitLab webhook idempotency against the real API (Enterprise P2 #17).
 * A local fake "Teams" endpoint fails the first call with 503 and then accepts.
 */
describe('e2e: delivery reliability', () => {
  let api: ChildProcess | undefined;
  let teams: Server;
  const received: string[] = [];
  let failNext = 1;
  const admin = new Client();

  before(async () => {
    teams = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (failNext > 0) {
          failNext -= 1;
          res.writeHead(503).end('busy');
          return;
        }
        received.push(body);
        res.writeHead(200).end('1');
      });
    });
    await new Promise<void>((r) => teams.listen(0, '127.0.0.1', () => r()));
    process.env['TEAMS_WEBHOOK_URL'] = `http://127.0.0.1:${(teams.address() as AddressInfo).port}/hook`;
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url);
    await admin.login('chanachai');
  });

  after(async () => {
    delete process.env['TEAMS_WEBHOOK_URL'];
    await stopApi(api);
    await new Promise<void>((r) => teams.close(() => r()));
  });

  it('queues a Teams ping that hits a 503 and the worker delivers it within a couple of minutes', async () => {
    const tickets = await admin.get<{ tickets: { id: string }[] }>('/api/bootstrap/tickets');
    const ticketId = tickets.body.tickets[0]!.id;
    const ping = await admin.post<{ sent: boolean; message?: string }>(
      `/api/v2/work/handoff-ping/${encodeURIComponent(ticketId)}`,
      { message: 'e2e outbox' },
    );
    assert.equal(ping.body.sent, false);

    const queued = await admin.get<{ messages: { id: number; status: string; attempts: number }[] }>('/api/ops/outbox');
    assert.equal(queued.body.messages.length, 1);
    assert.equal(queued.body.messages[0]!.status, 'pending');

    // Worker cron runs every minute; first retry is due after 1 minute.
    const deadline = Date.now() + 150_000;
    let status = 'pending';
    while (Date.now() < deadline && status !== 'sent') {
      await new Promise((r) => setTimeout(r, 5_000));
      const all = await admin.get<{ messages: { status: string }[] }>('/api/ops/outbox?status=sent');
      status = all.body.messages.length ? 'sent' : 'pending';
    }
    assert.equal(status, 'sent');
    assert.equal(received.length, 1);
    assert.match(received[0]!, /e2e outbox/);
  });

  it('processes a GitLab webhook delivery once even when GitLab redelivers it', async () => {
    const payload = {
      object_kind: 'push',
      ref: 'refs/heads/feature/OP-424242-e2e-branch',
      user_username: 'nobody',
      project: { id: 99, path_with_namespace: 'e2e/repo', web_url: 'https://git.example/e2e/repo' },
      commits: [{ id: 'abcdef1234567', title: 'e2e', timestamp: new Date().toISOString() }],
    };
    const send = () =>
      fetch(`${BASE}/api/integrations/gitlab/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Gitlab-Event': 'Push Hook',
          'X-Gitlab-Event-UUID': '0d6b3c3e-e2e0-4a1d-9c1b-000000000001',
        },
        body: JSON.stringify(payload),
      }).then((r) => r.json() as Promise<{ ok: boolean; duplicate?: boolean; branch?: string }>);
    const first = await send();
    assert.equal(first.branch, 'feature/OP-424242-e2e-branch');
    const second = await send();
    assert.equal(second.duplicate, true);

    const log = await admin.get<{ deliveries: { deliveryId: string; status: string }[] }>('/api/ops/webhooks');
    const rows = log.body.deliveries.filter((d) => d.deliveryId === '0d6b3c3e-e2e0-4a1d-9c1b-000000000001');
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.status, 'processed');
  });
});
