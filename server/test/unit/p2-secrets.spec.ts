import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decryptSecret, encryptSecret } from '../../src/common/crypto';
import { readConfig, readDbSsl, resolveSecretFiles } from '../../src/config';
import { Queryable } from '../../src/db/db.service';
import { rotateAllSecrets, rotateConnectionSecrets } from '../../src/db/rotate-keys';

const OLD = 'old-key-old-key-old-key-old-key-0001';
const NEW = 'new-key-new-key-new-key-new-key-0002';

describe('P2 secrets - *_FILE variables', () => {
  it('reads secrets from files, trims one trailing newline and lets the file win', () => {
    const files: Record<string, string> = {
      '/run/secrets/enc': 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6\n',
      '/run/secrets/db': 'postgres://app:s3cret@db:5432/manday\r\n',
    };
    const env = resolveSecretFiles(
      { TOKEN_ENC_KEY: 'ignored', TOKEN_ENC_KEY_FILE: '/run/secrets/enc', DATABASE_URL_FILE: '/run/secrets/db', OTHER_FILE: '/x' },
      (p) => {
        const v = files[p];
        if (v === undefined) throw new Error('ENOENT');
        return v;
      },
    );
    assert.equal(env['TOKEN_ENC_KEY'], 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6');
    assert.equal(env['DATABASE_URL'], 'postgres://app:s3cret@db:5432/manday');
    assert.equal(env['OTHER'], undefined, 'only known secret names are read');
  });

  it('fails fast with the variable name when a secret file is missing', () => {
    assert.throws(
      () => resolveSecretFiles({ OIDC_CLIENT_SECRET_FILE: '/nope' }, () => { throw new Error('ENOENT'); }),
      /OIDC_CLIENT_SECRET_FILE \(\/nope\) could not be read/,
    );
  });
});

describe('P2 secrets - database TLS', () => {
  it('is off unless DATABASE_SSL is set', () => {
    assert.equal(readDbSsl({}, true), false);
  });

  it('verifies certificates by default in production and with a private CA', () => {
    assert.deepEqual(readDbSsl({ DATABASE_SSL: 'true' }, true), { rejectUnauthorized: true });
    assert.deepEqual(readDbSsl({ DATABASE_SSL: 'true' }, false), { rejectUnauthorized: false });
    assert.deepEqual(
      readDbSsl({ DATABASE_SSL: 'true', DATABASE_SSL_CA_FILE: '/ca.pem' }, false, () => 'PEM'),
      { rejectUnauthorized: true, ca: 'PEM' },
    );
    assert.deepEqual(
      readDbSsl({ DATABASE_SSL: 'true', DATABASE_SSL_REJECT_UNAUTHORIZED: 'false' }, true),
      { rejectUnauthorized: false },
    );
  });

  it('flows through readConfig', () => {
    const cfg = readConfig({ NODE_ENV: 'production', TOKEN_ENC_KEY: NEW, DATABASE_SSL: 'true' });
    assert.deepEqual(cfg.dbSsl, { rejectUnauthorized: true });
  });
});

describe('P2 secrets - TOKEN_ENC_KEY rotation', () => {
  function fakeTx(rows: { id: string; token_enc: string }[]): Queryable & { rows: typeof rows } {
    return {
      rows,
      async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
        if (sql.startsWith('SELECT')) return rows.map((r) => ({ ...r })) as T[];
        const row = rows.find((r) => r.id === params[0]);
        if (row) row.token_enc = String(params[1]);
        return [] as T[];
      },
    } as Queryable & { rows: typeof rows };
  }

  it('re-encrypts rows still on an old key and leaves current ones alone', async () => {
    const tx = fakeTx([
      { id: 'gitlab', token_enc: encryptSecret('glpat-1', OLD) },
      { id: 'teams', token_enc: encryptSecret('https://hook', NEW) },
    ]);
    const result = await rotateConnectionSecrets(tx, NEW, [OLD]);
    assert.deepEqual(result.rotated, ['gitlab']);
    assert.deepEqual(result.alreadyCurrent, ['teams']);
    assert.equal(decryptSecret(tx.rows[0]!.token_enc, NEW), 'glpat-1', 'readable with the new key alone');
  });

  it('refuses (so the transaction rolls back) when a row cannot be decrypted', async () => {
    const tx = fakeTx([{ id: 'openproject', token_enc: encryptSecret('x', 'some-other-key-some-other-key-000') }]);
    await assert.rejects(rotateConnectionSecrets(tx, NEW, [OLD]), /could not decrypt: openproject/);
  });

  it('re-encrypts every table that stores a secret, including the per-team Teams webhooks', async () => {
    const store: Record<string, Record<string, string>> = {
      connections: { openproject: encryptSecret('op-token', OLD) },
      data_sources: { 'hr-leave': encryptSecret('hr-token', OLD) },
      teams: { 'team-rd': encryptSecret('https://teams.test/hook', OLD) },
    };
    const tx = {
      query: async (sql: string, params: unknown[] = []) => {
        const table = /(?:FROM|UPDATE) (\w+)/.exec(sql)![1]!;
        if (sql.startsWith('UPDATE')) {
          store[table]![params[0] as string] = params[1] as string;
          return [];
        }
        return Object.entries(store[table]!).map(([id, secret]) => ({ id, secret, token_enc: secret }));
      },
    } as unknown as Queryable;

    const result = await rotateAllSecrets(tx, NEW, [OLD]);

    assert.deepEqual(result.rotated, ['openproject', 'data_sources:hr-leave', 'teams:team-rd']);
    assert.equal(decryptSecret(store['teams']!['team-rd']!, NEW), 'https://teams.test/hook');
    assert.equal(decryptSecret(store['data_sources']!['hr-leave']!, NEW), 'hr-token');
    assert.equal(decryptSecret(store['connections']!['openproject']!, NEW), 'op-token');
  });
});
