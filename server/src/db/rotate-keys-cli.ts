import { Pool } from 'pg';
import { loadEnv, readConfig } from '../config';
import { poolAsQueryable } from './db.service';
import { rotateConnectionSecrets, rotateDataSourceSecrets } from './rotate-keys';

/**
 * TOKEN_ENC_KEY rotation (docs/คู่มือ-secrets.md):
 *   1. set the new key as TOKEN_ENC_KEY and the old one(s) in TOKEN_ENC_KEY_PREV
 *   2. npm --prefix server run rotate-keys   (or node dist/server/src/db/rotate-keys-cli.js)
 *   3. when it reports 0 failed, remove TOKEN_ENC_KEY_PREV and restart
 */
async function main(): Promise<void> {
  loadEnv();
  const config = readConfig();
  if (config.tokenEncKeyPrev.length === 0) {
    console.log('TOKEN_ENC_KEY_PREV is empty: nothing to rotate from (set the old key there first)');
  }
  const pool = new Pool({
    connectionString: config.databaseMigrationUrl,
    max: 1,
    ...(config.dbSsl ? { ssl: config.dbSsl } : {}),
  });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const q = poolAsQueryable(client as unknown as Pool);
    const connections = await rotateConnectionSecrets(q, config.tokenEncKey, config.tokenEncKeyPrev);
    const sources = await rotateDataSourceSecrets(q, config.tokenEncKey, config.tokenEncKeyPrev);
    const result = {
      rotated: [...connections.rotated, ...sources.rotated.map((id) => `data_sources:${id}`)],
      alreadyCurrent: [...connections.alreadyCurrent, ...sources.alreadyCurrent.map((id) => `data_sources:${id}`)],
    };
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target, detail) VALUES (NULL, 'security.key_rotation', 'connections', $1)`,
      [JSON.stringify({ rotated: result.rotated, alreadyCurrent: result.alreadyCurrent })],
    );
    await client.query('COMMIT');
    console.log(
      `rotated ${result.rotated.length} (${result.rotated.join(', ') || '-'}), already on the current key ${result.alreadyCurrent.length}, failed 0`,
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
