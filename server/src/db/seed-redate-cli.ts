import { Pool } from 'pg';
import { loadEnv, readConfig } from '../config';
import { poolAsQueryable } from './db.service';
import { redateDemoSeed } from './seed';

/** Moves an existing demo database's seed dates to the current week. All-or-nothing. */
async function main(): Promise<void> {
  loadEnv();
  const config = readConfig();
  if (config.production) {
    throw new Error('seed:redate is for demo databases only (refusing to run in production)');
  }
  const pool = new Pool({ connectionString: config.databaseUrl, ...(config.dbSsl ? { ssl: config.dbSsl } : {}) });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await redateDemoSeed(poolAsQueryable(client as unknown as Pool), (line) => console.log(line));
    await client.query('COMMIT');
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
