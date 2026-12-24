import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import express from 'express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { rememberOutsideAddresses } from './common/dns-cache';
import { loggerFor } from './common/json-logger';
import { requestObservabilityMiddleware } from './common/observability';
import {
  createRateLimitStore,
  createRateLimiterMiddleware,
  originCsrfMiddleware,
  securityHeadersMiddleware,
} from './common/security';
import { loadEnv, readConfig } from './config';
import { Db, poolAsQueryable } from './db/db.service';
import { migrateWithUrl } from './db/migrate';
import { repairDemoSeed, seedEnterpriseIfEmpty, seedIfEmpty } from './db/seed';

async function bootstrap(): Promise<void> {
  loadEnv();
  rememberOutsideAddresses();
  const config = readConfig();
  if (config.appRole === 'worker') {
    throw new Error('APP_ROLE=worker has no HTTP server: start dist/server/src/worker.js instead');
  }
  const app = await NestFactory.create(AppModule, {
    cors: false,
    ...loggerFor(config.production, 'manday-api'),
  });

  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.set('trust proxy', 1);
  expressApp.disable('x-powered-by');

  app.use(requestObservabilityMiddleware(config.production));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());

  const db = app.get(Db);

  const allowedOrigins = config.production
    ? [config.appUrl, ...config.corsOrigins].filter(Boolean)
    : [
        config.appUrl,
        ...config.corsOrigins,
        'http://127.0.0.1:4200',
        'http://localhost:4200',
        'http://127.0.0.1:8080',
        'http://localhost:8080',
      ].filter(Boolean);
  const allowedOriginSet = new Set(allowedOrigins);

  app.enableCors({
    origin: [...allowedOriginSet],
    credentials: true,
  });

  app.use(securityHeadersMiddleware(config.production));
  app.use(originCsrfMiddleware(allowedOriginSet, config.production));
  app.use(createRateLimiterMiddleware({ store: createRateLimitStore(config.redisUrl) }));
  app.useGlobalFilters(new AllExceptionsFilter(config.production));
  // Exit by ourselves: in a container node is process 1, where Nest's repeated SIGTERM does nothing, and an
  // open Redis connection then kept the old container alive until Docker killed it 10 seconds later.
  app.enableShutdownHooks([], { useProcessExit: true });

  if (config.runMigrationsOnBoot) {
    await migrateWithUrl(config.databaseMigrationUrl, config.dbSsl, (line) => console.log(line));
  } else {
    console.log('skip migrations on boot (RUN_MIGRATIONS_ON_BOOT=false; run migrate-cli first)');
  }
  const disableAutoSeed =
    config.production || String(process.env['DISABLE_AUTO_SEED'] ?? '').toLowerCase() === 'true';
  if (disableAutoSeed) {
    console.log(
      config.production
        ? 'skip auto-seed (production)'
        : 'skip auto-seed (DISABLE_AUTO_SEED=true)',
    );
  } else {
    const queryable = poolAsQueryable(db.pool);
    await seedIfEmpty(queryable, (line) => console.log(line));
    await seedEnterpriseIfEmpty(queryable, (line) => console.log(line));
    await repairDemoSeed(queryable, (line) => console.log(line));
  }

  await app.listen(config.port, config.host);
  console.log(`manday server (${config.appRole}) listening on http://${config.host}:${config.port}`);
}

bootstrap().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
