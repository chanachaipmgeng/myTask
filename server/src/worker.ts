import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loggerFor } from './common/json-logger';
import { loadEnv, readConfig } from './config';
import { migrateWithUrl } from './db/migrate';

/**
 * Background worker: scheduled OpenProject sync, KPI snapshots, score ledger, retention.
 * No HTTP server. Run alongside one or more `APP_ROLE=api` instances.
 * Every job takes a Postgres advisory lock, so a second worker is safe (it just skips).
 */
async function bootstrap(): Promise<void> {
  loadEnv();
  process.env['APP_ROLE'] = 'worker';
  const config = readConfig();
  const log = new Logger('Worker');

  // Must run before the context starts: services touch the schema in their init hooks.
  if (config.runMigrationsOnBoot) {
    await migrateWithUrl(config.databaseMigrationUrl, config.dbSsl, (line) => log.log(line));
  }

  const app = await NestFactory.createApplicationContext(AppModule, loggerFor(config.production, 'manday-worker'));
  app.enableShutdownHooks();
  log.log('manday worker started (scheduled jobs on, HTTP off)');
}

bootstrap().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
