import { AsyncLocalStorage } from 'node:async_hooks';
import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { APP_CONFIG, AppConfig } from '../config';

// OID 1082 = PostgreSQL DATE — return exact 'YYYY-MM-DD' string without local TZ Date shift.
types.setTypeParser(1082, (val: string) => val);

export type DbProfile = 'primary' | 'demo';

const dbProfileContext = new AsyncLocalStorage<DbProfile>();

export interface Queryable {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]): Promise<T[]>;
}

function asQueryable(client: Pick<PoolClient, 'query'>): Queryable {
  return {
    async query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
      const result = await client.query<T>(sql, params);
      return result.rows;
    },
  };
}

@Injectable()
export class Db implements OnModuleDestroy, Queryable {
  private readonly log = new Logger(Db.name);
  private readonly primaryPool: Pool;
  private readonly demoPool: Pool | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.primaryPool = new Pool({
      connectionString: config.databaseUrl,
      max: config.dbPoolMax,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 30_000,
      ...(config.dbSsl ? { ssl: config.dbSsl } : {}),
    });
    this.primaryPool.on('error', (err) => {
      this.log.error(`Unexpected idle PostgreSQL client error (primary): ${err.message}`);
    });

    if (config.demoDatabaseUrl && config.demoDatabaseUrl !== config.databaseUrl) {
      this.demoPool = new Pool({
        connectionString: config.demoDatabaseUrl,
        max: Math.max(4, Math.floor(config.dbPoolMax / 2)),
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 30_000,
        statement_timeout: 30_000,
        ...(config.dbSsl ? { ssl: config.dbSsl } : {}),
      });
      this.demoPool.on('error', (err) => {
        this.log.error(`Unexpected idle PostgreSQL client error (demo): ${err.message}`);
      });
    } else {
      this.demoPool = null;
    }
  }

  get pool(): Pool {
    return dbProfileContext.getStore() === 'demo' && this.demoPool ? this.demoPool : this.primaryPool;
  }

  hasDemoPool(): boolean {
    return this.demoPool !== null;
  }

  activeProfile(): DbProfile {
    return dbProfileContext.getStore() === 'demo' && this.demoPool ? 'demo' : 'primary';
  }

  runWithProfile<T>(profile: DbProfile, work: () => T): T {
    const safeProfile: DbProfile = profile === 'demo' && this.demoPool ? 'demo' : 'primary';
    return dbProfileContext.run(safeProfile, work);
  }

  async pingProfile(profile: DbProfile): Promise<boolean> {
    const target = profile === 'demo' ? this.demoPool : this.primaryPool;
    if (!target) return false;
    try {
      await target.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async withAdvisoryLock<T>(
    lockKey: number,
    work: () => Promise<T>,
  ): Promise<{ acquired: true; result: T } | { acquired: false }> {
    const client = await this.pool.connect();
    let locked = false;
    try {
      const res = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [lockKey],
      );
      locked = Boolean(res.rows[0]?.locked);
      if (!locked) {
        return { acquired: false };
      }
      const result = await work();
      return { acquired: true, result };
    } finally {
      if (locked) {
        await client.query('SELECT pg_advisory_unlock($1)', [lockKey]).catch(() => undefined);
      }
      client.release();
    }
  }

  async query<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.pool.query<T>(sql, params);
    return result.rows;
  }

  async one<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async tx<T>(work: (client: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(asQueryable(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async audit(actorId: string | null, action: string, target: string | null, detail: unknown = {}): Promise<void> {
    await this.pool.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1, $2, $3, $4)', [
      actorId,
      action,
      target,
      JSON.stringify(detail),
    ]);
  }

  async onModuleDestroy(): Promise<void> {
    await this.primaryPool.end();
    if (this.demoPool) {
      await this.demoPool.end();
    }
  }
}

export function poolAsQueryable(pool: Pool): Queryable {
  return asQueryable(pool);
}
