import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readConfig } from '../../src/config';
import { Db } from '../../src/db/db.service';
import {
  MAX_ATTEMPTS,
  TeamsOutboxService,
  isRetryableStatus,
  nextAttemptDelayMin,
} from '../../src/integrations/teams/teams-outbox.service';

function fakeDb() {
  const inserts: unknown[][] = [];
  const audits: string[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM connections')) return [];
      if (sql.startsWith('INSERT INTO outbound_messages')) {
        inserts.push(params);
        return [{ id: '7' }];
      }
      return [];
    },
    one: async () => null,
    audit: async (_a: string | null, action: string) => {
      audits.push(action);
    },
  } as unknown as Db;
  return { db, inserts, audits };
}

const config = { ...readConfig({}), teams: { webhookUrl: 'https://teams.example/hook', defaultChannel: 'x' } };
const respond = (status: number) => (async () => new Response('x', { status })) as unknown as typeof fetch;

describe('P2 resilience - Teams outbox', () => {
  it('retries only transient failures', () => {
    for (const s of [500, 502, 503, 408, 429]) assert.equal(isRetryableStatus(s), true, String(s));
    for (const s of [400, 401, 403, 404, 410]) assert.equal(isRetryableStatus(s), false, String(s));
  });

  it('backs off 1, 5, 15, 60, 360 minutes and then gives up', () => {
    assert.deepEqual([1, 2, 3, 4, 5].map(nextAttemptDelayMin), [1, 5, 15, 60, 360]);
    assert.equal(nextAttemptDelayMin(MAX_ATTEMPTS), null);
  });

  it('sends immediately when Teams answers 2xx', async () => {
    const { db, inserts } = fakeDb();
    const svc = new TeamsOutboxService(db, config, respond(200));
    assert.deepEqual(await svc.sendTeams('hi', 'test'), { sent: true, queued: false });
    assert.equal(inserts.length, 0);
  });

  it('queues a transient failure without storing the webhook URL', async () => {
    const { db, inserts, audits } = fakeDb();
    const svc = new TeamsOutboxService(db, config, respond(503));
    const out = await svc.sendTeams('hello', 'handoff.ping', 'paweena');
    assert.equal(out.sent, false);
    assert.equal(out.queued, true);
    assert.equal(inserts.length, 1);
    assert.ok(!JSON.stringify(inserts[0]).includes('teams.example'), 'webhook URL is not persisted');
    assert.deepEqual(audits, ['outbox.queued']);
  });

  it('does not queue permanent failures or network-free misconfiguration', async () => {
    const { db, inserts } = fakeDb();
    const out = await new TeamsOutboxService(db, config, respond(404)).sendTeams('x', 't');
    assert.equal(out.queued, false);
    const none = { ...readConfig({}), teams: { webhookUrl: '', defaultChannel: 'x' } };
    const out2 = await new TeamsOutboxService(db, none, respond(200)).sendTeams('x', 't');
    assert.equal(out2.sent, false);
    assert.equal(out2.queued, false);
    assert.equal(inserts.length, 0);
  });

  it('queues network errors', async () => {
    const { db, inserts } = fakeDb();
    const boom = (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;
    const out = await new TeamsOutboxService(db, config, boom).sendTeams('x', 't');
    assert.equal(out.queued, true);
    assert.equal(inserts.length, 1);
  });
});

describe('Ops delivery screen - outbox summary and retry all', () => {
  it('counts pending, dead and sent in the last day', async () => {
    const db = {
      query: async () => [{ pending: '3', dead: '2', sent: '11', oldest: new Date('2026-12-09T01:00:00Z') }],
    } as unknown as Db;
    const s = await new TeamsOutboxService(db, config, respond(200)).summary();
    assert.deepEqual(s, { pending: 3, dead: 2, sentLast24h: 11, oldestPendingAt: '2026-12-09T01:00:00.000Z' });
  });

  it('re-queues only dead messages and audits once', async () => {
    const sqls: string[] = [];
    const audits: unknown[] = [];
    const db = {
      query: async (sql: string) => {
        sqls.push(sql);
        return [{ id: '1' }, { id: '2' }];
      },
      audit: async (_a: string | null, action: string, _t: string, detail: unknown) => {
        audits.push({ action, detail });
      },
    } as unknown as Db;
    const n = await new TeamsOutboxService(db, config, respond(200)).retryDead('admin1');
    assert.equal(n, 2);
    assert.match(sqls[0]!, /status = 'dead'/);
    assert.match(sqls[0]!, /LIMIT 500/);
    assert.deepEqual(audits, [{ action: 'outbox.retry', detail: { count: 2, all: true } }]);
  });

  it('does not audit when nothing was dead', async () => {
    let audited = false;
    const db = {
      query: async () => [],
      audit: async () => {
        audited = true;
      },
    } as unknown as Db;
    assert.equal(await new TeamsOutboxService(db, config, respond(200)).retryDead(null), 0);
    assert.equal(audited, false);
  });
});
