import { SchedulerRegistry } from '@nestjs/schedule';
import { loadEnv, readConfig } from '../config';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';
import { Db } from './db.service';

/**
 * Stores which urgent tickets interrupted which work, for tickets synced before that link was kept
 * (docs/คู่มือ.md). Run once after updating: node dist/server/src/db/fill-interrupts-cli.js
 * Reads myProject and never writes to it. Scores do not change.
 */
async function main(): Promise<void> {
  loadEnv();
  const config = readConfig();
  const db = new Db(config);
  try {
    const result = await new OpenProjectSyncService(db, config, new SchedulerRegistry()).fillInterrupts();
    for (const message of result.errors) console.log(message);
    console.log(`read ${result.read}, updated ${result.updated}, failed ${result.errors.length}`);
    if (result.errors.length > 0) process.exitCode = 1;
  } finally {
    await db.onModuleDestroy();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
