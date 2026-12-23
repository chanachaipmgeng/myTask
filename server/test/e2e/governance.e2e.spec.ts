import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import {
  Client,
  resetDatabase,
  startApi,
  stopApi,
  testDatabaseUrl,
  waitForLedger,
} from './harness';

// Seed accounts (shared/seed.ts): itsara = member in watchara's team, watchara = lead, chanachai = admin.
const MEMBER = 'itsara';
const LEAD = 'watchara';
const ADMIN = 'chanachai';

describe('e2e: governance, privacy and ticket loading over HTTP', () => {
  let api: ChildProcess | undefined;

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url);
  });

  after(async () => {
    await stopApi(api);
  });

  it('serves health without login and refuses protected routes', async () => {
    const anon = new Client();
    assert.equal((await anon.get('/api/health')).status, 200);
    assert.equal((await anon.get('/api/scores/totals')).status, 401);
    assert.equal((await anon.get('/api/privacy/me/export')).status, 401);
  });

  it('rejects a mutating request from a foreign origin (CSRF)', async () => {
    const res = await fetch(`${'http://127.0.0.1:' + (process.env['E2E_API_PORT'] ?? 3199)}/api/auth/dev`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ personId: ADMIN }),
    });
    assert.equal(res.status, 403);
  });

  it('scores the seeded tickets on the server after boot', async () => {
    const admin = new Client();
    await admin.login(ADMIN);
    const count = await waitForLedger(admin);
    assert.ok(count > 10, `ledger has ${count} tickets`);
  });

  it('shows a member only their own official scores', async () => {
    const member = new Client();
    await member.login(MEMBER);
    const totals = await member.get<{ totals: { assigneeId: string }[] }>('/api/scores/totals');
    assert.equal(totals.status, 200);
    assert.ok(totals.body.totals.length > 0);
    assert.ok(totals.body.totals.every((t) => t.assigneeId === MEMBER));

    const people = await member.get<{ people: { personId: string }[] }>('/api/scores/people');
    assert.deepEqual(
      people.body.people.map((p) => p.personId),
      [MEMBER],
    );

    assert.equal((await member.post('/api/scores/recompute')).status, 403);
    assert.equal((await member.get('/api/governance/audit/verify')).status, 403);
    assert.equal((await member.get(`/api/privacy/access-log?personId=${LEAD}`)).status, 403);
  });

  it('logs a lead viewing team scores and shows it on the member access log', async () => {
    const lead = new Client();
    await lead.login(LEAD);
    const totals = await lead.get<{ totals: { assigneeId: string }[] }>('/api/scores/totals');
    assert.ok(totals.body.totals.some((t) => t.assigneeId === MEMBER), 'lead sees the member');

    const member = new Client();
    await member.login(MEMBER);
    const log = await member.get<{ entries: { actorId: string; action: string }[] }>('/api/privacy/access-log');
    assert.ok(
      log.body.entries.some((e) => e.actorId === LEAD && e.action === 'privacy.score_view'),
      'member sees that the lead viewed their scores',
    );
  });

  it('exports the signed-in person’s data and records the export', async () => {
    const member = new Client();
    await member.login(MEMBER);
    const res = await member.get<{ person: { id: string; oidc_subject?: unknown }; tickets: unknown[] }>(
      '/api/privacy/me/export',
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.person.id, MEMBER);
    assert.equal('oidc_subject' in res.body.person, false);
    assert.ok(Array.isArray(res.body.tickets));
    const log = await member.get<{ entries: { action: string }[] }>('/api/privacy/access-log');
    assert.ok(log.body.entries.some((e) => e.action === 'privacy.export'));
  });

  it('tells signed-in users which release they are on', async () => {
    const member = new Client();
    const before = await member.get<{ deployment: { version?: string } }>('/api/bootstrap');
    assert.equal('version' in before.body.deployment, false);
    await member.login(MEMBER);
    const after = await member.get<{ deployment: { version?: string } }>('/api/bootstrap');
    assert.equal(typeof after.body.deployment.version, 'string');
  });

  it('returns only changes on a delta ticket load', async () => {
    const lead = new Client();
    await lead.login(LEAD);
    // The server re-sends rows from a 5 s overlap window; the seed was written just before
    // this suite started, so step past that window first.
    await new Promise((r) => setTimeout(r, 6_000));
    const full = await lead.get<{ mode: string; count: number; serverTime: string }>('/api/bootstrap/tickets');
    assert.equal(full.body.mode, 'full');
    assert.ok(full.body.count > 0);
    const delta = await lead.get<{ mode: string; count: number; removedIds: string[] }>(
      `/api/bootstrap/tickets?updatedSince=${encodeURIComponent(full.body.serverTime)}`,
    );
    assert.equal(delta.body.mode, 'delta');
    assert.equal(delta.body.count, 0);
    assert.deepEqual(delta.body.removedIds, []);
  });

  it('lets an admin recompute scores and verify an intact audit chain', async () => {
    const admin = new Client();
    await admin.login(ADMIN);
    const recompute = await admin.post<{ ok: boolean; tickets: number }>('/api/scores/recompute');
    assert.equal(recompute.status, 201);
    assert.equal(recompute.body.ok, true);
    assert.ok(recompute.body.tickets > 0);

    const verify = await admin.get<{ ok: boolean; rows: number; problems: unknown[] }>(
      '/api/governance/audit/verify',
    );
    assert.equal(verify.body.ok, true);
    assert.ok(verify.body.rows > 0);
    assert.deepEqual(verify.body.problems, []);
  });
});
