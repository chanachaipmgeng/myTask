import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AuthService } from '../../src/auth/auth.service';
import { samePassword } from '../../src/common/crypto';
import { rateLimitBucket } from '../../src/common/security';
import { readConfig } from '../../src/config';

const PASSWORD = 'correct-horse-battery';

function config(env: Record<string, string>) {
  return readConfig({
    NODE_ENV: 'production',
    TOKEN_ENC_KEY: 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6',
    ...env,
  });
}

describe('test sign-in (user name + shared test password)', () => {
  it('exists on UAT only, and only while a password is set', () => {
    assert.equal(config({ APP_ENV: 'uat', AUTH_TEST_PASSWORD: PASSWORD }).testLoginPassword, PASSWORD);
    assert.equal(config({ APP_ENV: 'uat' }).testLoginPassword, '');
    assert.equal(config({ APP_ENV: 'prd', AUTH_TEST_PASSWORD: PASSWORD }).testLoginPassword, '');
    assert.equal(config({ AUTH_TEST_PASSWORD: PASSWORD }).testLoginPassword, '');
  });

  it('refuses to start UAT with a password that is easy to guess', () => {
    assert.throws(() => config({ APP_ENV: 'uat', AUTH_TEST_PASSWORD: 'short' }), /AUTH_TEST_PASSWORD/);
  });

  it('compares the whole password, whatever its length or script', async () => {
    assert.equal(await samePassword(PASSWORD, PASSWORD), true);
    assert.equal(await samePassword('รหัสทดสอบยาวพอ', 'รหัสทดสอบยาวพอ'), true);
    for (const wrong of ['', PASSWORD.slice(0, -1), `${PASSWORD}x`, PASSWORD.toUpperCase()]) {
      assert.equal(await samePassword(wrong, PASSWORD), false, wrong);
    }
  });

  it('turns away a wrong password before looking anyone up, and records it', async () => {
    const audited: unknown[][] = [];
    const db = { audit: async (...args: unknown[]) => void audited.push(args) };
    const service = new AuthService(db as never, config({ APP_ENV: 'uat', AUTH_TEST_PASSWORD: PASSWORD }));
    await assert.rejects(service.loginWithTestPassword('someone', 'wrong', {} as never), { status: 401 });
    assert.equal(audited[0]?.[1], 'auth.test_login_failed');
  });

  it('turns everyone away when it is off, also with an empty password', async () => {
    const service = new AuthService({} as never, config({ APP_ENV: 'prd', AUTH_TEST_PASSWORD: PASSWORD }));
    await assert.rejects(service.loginWithTestPassword('someone', PASSWORD, {} as never), { status: 401 });
    await assert.rejects(service.loginWithTestPassword('someone', '', {} as never), { status: 401 });
  });

  it('is limited per address like the other sign-in routes', () => {
    assert.equal(rateLimitBucket('/api/auth/test')?.bucketName, 'auth');
  });
});
