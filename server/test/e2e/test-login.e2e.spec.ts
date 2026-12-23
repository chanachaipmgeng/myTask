import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { BASE, Client, resetDatabase, startApi, stopApi, testDatabaseUrl } from './harness';

const PASSWORD = 'uat-only-test-password';

describe('e2e: test sign-in on UAT', () => {
  let api: ChildProcess | undefined;

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url, { AUTH_DEV_LOGIN: 'false', APP_ENV: 'uat', AUTH_TEST_PASSWORD: PASSWORD });
  });
  after(() => stopApi(api));

  it('is offered on the login page without giving anything away', async () => {
    const visitor = new Client();
    const me = await visitor.get<Record<string, unknown>>('/api/auth/me');
    assert.equal(me.body['testLoginEnabled'], true);
    assert.equal(me.body['devLoginEnabled'], false);
    const start = await visitor.get<{ auth: Record<string, unknown> }>('/api/bootstrap');
    assert.equal(start.body.auth['testLoginEnabled'], true);
    assert.ok(!JSON.stringify([me.body, start.body]).includes(PASSWORD));
  });

  it('gives the same answer for a wrong password, a wrong name and a missing one', async () => {
    const answers = [];
    for (const body of [{ personId: 'chanachai', password: 'nope' }, { personId: 'nobody', password: PASSWORD }, { personId: 'chanachai' }, {}, { personId: ['chanachai'], password: PASSWORD }]) {
      const res = await new Client().post<{ message?: string }>('/api/auth/test', body);
      assert.equal(res.status, 401, JSON.stringify(body));
      answers.push(res.body.message);
    }
    assert.equal(new Set(answers).size, 1);
  });

  it('signs in with the password for half a day at most, and leaves the password-free way shut', async () => {
    const people = new Client();
    assert.equal((await people.post('/api/auth/dev', { personId: 'chanachai' })).status, 401);
    const res = await fetch(`${BASE}/api/auth/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE },
      body: JSON.stringify({ personId: 'chanachai', password: PASSWORD }),
    });
    assert.equal(res.status, 201);
    const cookie = res.headers.get('set-cookie') ?? '';
    const expires = Date.parse(/expires=([^;]+)/i.exec(cookie)?.[1] ?? '');
    assert.ok(expires > Date.now() && expires <= Date.now() + 12 * 3_600_000 + 5_000, cookie.replace(/=[^;]+/, '=…'));
    const me = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookie.split(';')[0]! } });
    assert.equal(((await me.json()) as { authenticated: boolean }).authenticated, true);
  });
});
