import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { findUp } from '../config';

/** Opens a short-lived pool on `connectionString` (the schema owner), migrates, closes it. */
export async function migrateWithUrl(
  connectionString: string,
  ssl: boolean,
  log: (line: string) => void = () => undefined,
): Promise<string[]> {
  const pool = new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 10_000,
    ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  try {
    return await migrate(pool, log);
  } finally {
    await pool.end();
  }
}

/**
 * Applies server/migrations/*.sql in name order, once each, inside a transaction.
 * An advisory lock keeps two server instances from migrating at the same time.
 */
export async function migrate(pool: Pool, log: (line: string) => void = () => undefined): Promise<string[]> {
  const dir = findUp('migrations');
  if (!dir) {
    throw new Error('migrations folder not found');
  }
  const files = readdirSync(dir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');
    const done = new Set(
      (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((row) => row.name),
    );
    for (const file of files) {
      if (done.has(file)) {
        continue;
      }
      const sql = readFileSync(join(dir, file), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      await client.query('BEGIN');
      try {
        await client.query("SET LOCAL lock_timeout = '10s'");
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      applied.push(file);
      log(`migrated ${file}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined);
    client.release();
  }
  return applied;
}
