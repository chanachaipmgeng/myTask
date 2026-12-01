import { loadEnv, readConfig } from '../config';
import { migrateWithUrl } from './migrate';

/**
 * One-shot migration step (docker compose `migrate` service, CI, manual runs).
 * Connects with DATABASE_MIGRATION_URL (schema owner), falling back to DATABASE_URL.
 */
async function main(): Promise<void> {
  loadEnv();
  const config = readConfig();
  const applied = await migrateWithUrl(config.databaseMigrationUrl, config.dbSsl, (line) => console.log(line));
  if (applied.length === 0) {
    console.log('migrations up to date');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
