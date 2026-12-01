import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import {
  MemoryRateLimitStore,
  RateLimitStore,
  RedisRateLimitClient,
  RedisRateLimitStore,
  createRateLimitStore,
  createRateLimiterMiddleware,
  rateLimitBucket,
} from '../../src/common/security';
import { AppConfig, jobsEnabled, parseAppRole, readConfig } from '../../src/config';
import { Db } from '../../src/db/db.service';
import { KpiSnapshotService } from '../../src/kpi/kpi-snapshot.service';
import { RetentionService } from '../../src/privacy/retention.service';
import { ScoreLedgerService } from '../../src/scoring/score-ledger.service';

const PROD_KEY = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6';

describe('Enterprise P1 ops — config', () => {
  it('dev defaults: role all, migrate on boot, migration URL = DATABASE_URL, no Redis', () => {
    const c = readConfig({ DATABASE_URL: 'postgres://u:p@h:5432/d' });
    assert.equal(c.appRole, 'all');
    assert.equal(c.runMigrationsOnBoot, true);
    assert.equal(c.databaseMigrationUrl, 'postgres://u:p@h:5432/d');
    assert.equal(c.redisUrl, '');
  });

  it('production defaults: no migration on boot', () => {
    const c = readConfig({ NODE_ENV: 'production', TOKEN_ENC_KEY: PROD_KEY });
    assert.equal(c.runMigrationsOnBoot, false);
    assert.equal(c.appRole, 'all');
  });

  it('explicit env wins over the defaults', () => {
    const prod = readConfig({
      NODE_ENV: 'production',
      TOKEN_ENC_KEY: PROD_KEY,
      RUN_MIGRATIONS_ON_BOOT: 'true',
      APP_ROLE: 'API',
      DATABASE_URL: 'postgres://app@db/x',
      DATABASE_MIGRATION_URL: ' postgres://owner@db/x ',
      REDIS_URL: 'redis://redis:6379',
    });
    assert.equal(prod.runMigrationsOnBoot, true);
    assert.equal(prod.appRole, 'api');
    assert.equal(prod.databaseUrl, 'postgres://app@db/x');
    assert.equal(prod.databaseMigrationUrl, 'postgres://owner@db/x');
    assert.equal(prod.redisUrl, 'redis://redis:6379');
    assert.equal(readConfig({ RUN_MIGRATIONS_ON_BOOT: 'false' }).runMigrationsOnBoot, false);
  });

  it('rejects an unknown APP_ROLE instead of silently running every job', () => {
    assert.throws(() => parseAppRole('workers'), /APP_ROLE/);
    assert.equal(parseAppRole(undefined), 'all');
    assert.equal(parseAppRole(' Worker '), 'worker');
  });

  it('jobsEnabled is true for all and worker, false for api', () => {
    assert.equal(jobsEnabled({ appRole: 'all' }), true);
    assert.equal(jobsEnabled({ appRole: 'worker' }), true);
    assert.equal(jobsEnabled({ appRole: 'api' }), false);
  });
});

/** Db stub that fails the test if a disabled job touches the database. */
function untouchableDb(): { db: Db; calls: string[] } {
  const calls: string[] = [];
  const handler: ProxyHandler<object> = {
    get(_t, prop) {
      return () => {
        calls.push(String(prop));
        return Promise.resolve({ acquired: false });
      };
    },
  };
  return { db: new Proxy({}, handler) as unknown as Db, calls };
}

describe('Enterprise P1 ops — jobs stay off on APP_ROLE=api', () => {
  const apiConfig = readConfig({ APP_ROLE: 'api' }) as AppConfig;
  const workerConfig = readConfig({ APP_ROLE: 'worker' }) as AppConfig;

  it('KPI crons, score ledger and retention return without touching the DB', async () => {
    const { db, calls } = untouchableDb();
    const kpi = new KpiSnapshotService(db, apiConfig);
    await kpi.cleanupExpiredSessions();
    await kpi.scheduledCapture();
    const ledger = new ScoreLedgerService(db, apiConfig);
    ledger.onApplicationBootstrap();
    await ledger.scheduledRefresh();
    await new RetentionService(db, apiConfig).scheduledRun();
    assert.deepEqual(calls, []);
  });

  it('worker runs the KPI crons under advisory locks', async () => {
    const { db, calls } = untouchableDb();
    const kpi = new KpiSnapshotService(db, workerConfig);
    await kpi.cleanupExpiredSessions();
    await kpi.scheduledCapture();
    assert.deepEqual(calls, ['withAdvisoryLock', 'withAdvisoryLock']);
  });
});

class FakeRedis implements RedisRateLimitClient {
  readonly counts = new Map<string, number>();
  readonly ttl = new Map<string, number>();
  readonly log: string[] = [];
  failWith: Error | null = null;

  async incr(key: string): Promise<number> {
    this.log.push(`incr ${key}`);
    if (this.failWith) throw this.failWith;
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return n;
  }
  async pexpire(key: string, ms: number): Promise<number> {
    this.log.push(`pexpire ${key} ${ms}`);
    this.ttl.set(key, ms);
    return 1;
  }
  async pttl(key: string): Promise<number> {
    return this.ttl.get(key) ?? -1;
  }
}

function fakeReq(path: string, ip = '10.0.0.1'): Request {
  return { path, originalUrl: path, ip, socket: { remoteAddress: ip } } as unknown as Request;
}

function fakeRes(): Response & { statusCode: number; headers: Record<string, string> } {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      res.headers[name] = value;
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json() {
      return res;
    },
  };
  return res as unknown as Response & { statusCode: number; headers: Record<string, string> };
}

/** Runs the middleware and resolves with whether next() was called. */
function run(mw: ReturnType<typeof createRateLimiterMiddleware>, path: string, ip?: string) {
  const res = fakeRes();
  return new Promise<{ passed: boolean; res: typeof res }>((resolve) => {
    const next: NextFunction = () => resolve({ passed: true, res });
    const origJson = res.json.bind(res);
    (res as unknown as { json: () => unknown }).json = () => {
      origJson();
      resolve({ passed: false, res });
      return res;
    };
    mw(fakeReq(path, ip), res, next);
  });
}

describe('Enterprise P1 ops — rate limiter store', () => {
  it('picks memory without REDIS_URL and Redis when it is set', () => {
    let created = '';
    const factory = (url: string) => {
      created = url;
      return new FakeRedis();
    };
    assert.equal(createRateLimitStore('', factory).kind, 'memory');
    assert.equal(createRateLimitStore(undefined, factory).kind, 'memory');
    assert.equal(created, '');
    const store = createRateLimitStore(' redis://redis:6379 ', factory);
    assert.equal(store.kind, 'redis');
    assert.ok(store instanceof RedisRateLimitStore);
    assert.equal(created, 'redis://redis:6379');
  });

  it('keeps the existing per-minute limits', () => {
    assert.deepEqual(rateLimitBucket('/api/work-items'), { bucketName: 'default', limit: 300 });
    assert.deepEqual(rateLimitBucket('/api/auth/login'), { bucketName: 'auth', limit: 30 });
    assert.deepEqual(rateLimitBucket('/api/auth/me'), { bucketName: 'default', limit: 300 });
    assert.deepEqual(rateLimitBucket('/api/ai/chat'), { bucketName: 'heavy', limit: 20 });
    assert.deepEqual(rateLimitBucket('/api/analytics/run'), { bucketName: 'heavy', limit: 20 });
    assert.deepEqual(rateLimitBucket('/api/integrations/openproject/sync'), { bucketName: 'sync', limit: 30 });
    assert.deepEqual(rateLimitBucket('/api/integrations/gitlab/webhook'), { bucketName: 'sync', limit: 30 });
    assert.equal(rateLimitBucket('/api/health'), null);
    assert.equal(rateLimitBucket('/assets/x.js'), null);
  });

  it('Redis store: INCR + PEXPIRE on the first hit of a `${bucket}:${ip}` key', async () => {
    const redis = new FakeRedis();
    const store = new RedisRateLimitStore(redis);
    const first = await store.hit('auth:10.0.0.1', 60_000);
    const second = await store.hit('auth:10.0.0.1', 60_000);
    assert.equal(first.count, 1);
    assert.equal(second.count, 2);
    assert.deepEqual(redis.log, [
      'incr manday:rl:auth:10.0.0.1',
      'pexpire manday:rl:auth:10.0.0.1 60000',
      'incr manday:rl:auth:10.0.0.1',
    ]);
  });

  it('Redis store re-arms a key that lost its expiry', async () => {
    const redis = new FakeRedis();
    redis.counts.set('manday:rl:default:x', 5);
    const hit = await new RedisRateLimitStore(redis).hit('default:x', 60_000);
    assert.equal(hit.count, 6);
    assert.equal(redis.ttl.get('manday:rl:default:x'), 60_000);
  });

  it('returns 429 with Retry-After once the auth limit (30) is passed, shared across limiter instances', async () => {
    const redis = new FakeRedis();
    // Two API instances, one Redis: the count is shared.
    const a = createRateLimiterMiddleware({ store: new RedisRateLimitStore(redis) });
    const b = createRateLimiterMiddleware({ store: new RedisRateLimitStore(redis) });
    for (let i = 0; i < 30; i++) {
      const { passed } = await run(i % 2 ? a : b, '/api/auth/login');
      assert.equal(passed, true, `request ${i + 1} should pass`);
    }
    const blocked = await run(a, '/api/auth/login');
    assert.equal(blocked.passed, false);
    assert.equal(blocked.res.statusCode, 429);
    assert.ok(Number(blocked.res.headers['Retry-After']) >= 1);
    // Another IP is unaffected.
    assert.equal((await run(a, '/api/auth/login', '10.0.0.2')).passed, true);
  });

  it('fails open with a warning when Redis errors', async () => {
    const redis = new FakeRedis();
    redis.failWith = new Error('connect ECONNREFUSED');
    const warnings: string[] = [];
    const mw = createRateLimiterMiddleware({
      store: new RedisRateLimitStore(redis),
      warn: (m) => warnings.push(m),
    });
    for (let i = 0; i < 40; i++) {
      assert.equal((await run(mw, '/api/auth/login')).passed, true);
    }
    assert.equal(warnings.length, 1, 'warning is throttled');
    assert.match(warnings[0]!, /redis.*ECONNREFUSED/);
  });

  it('memory store still limits per instance', async () => {
    const store: RateLimitStore = new MemoryRateLimitStore();
    const mw = createRateLimiterMiddleware({ store });
    for (let i = 0; i < 20; i++) {
      assert.equal((await run(mw, '/api/ai/chat')).passed, true);
    }
    assert.equal((await run(mw, '/api/ai/chat')).passed, false);
  });
});
