import { Controller, ForbiddenException, Get, Header, Inject, Req, UnauthorizedException } from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { FORMULA_VERSION } from '../../../shared/domain/score-ledger';
import { AuthedRequest, Public } from '../auth/auth.guard';
import { timingSafeEqualStr } from '../common/crypto';
import { renderHttpHistogram } from '../common/observability';
import { TtlCache } from '../common/ttl-cache';
import { APP_CONFIG, AppConfig } from '../config';
import { Db } from '../db/db.service';

const loopDelay = monitorEventLoopDelay({ resolution: 20 });
loopDelay.enable();

interface DbGauges {
  syncRuns: { connection: string; status: string; finishedAt: number | null; lastSuccessAt: number | null }[];
  ledgerTickets: number;
  ledgerStale: number;
  auditRows: number;
  activeSessions: number;
}

/**
 * Prometheus scrape endpoint (Enterprise P2 #13). Served at /metrics on the API port only;
 * nginx proxies /api/ alone, so it is not reachable from the public web entry.
 */
@Controller()
export class MetricsController {
  private readonly dbCache = new TtlCache<DbGauges>(15_000, 1);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async metrics(@Req() req: AuthedRequest): Promise<string> {
    this.authorize(req.headers['authorization']);
    const db = await this.dbCache.getOrSet('db', () => this.readDbGauges()).catch(() => null);
    return renderMetrics({
      db,
      pool: { total: this.db.pool.totalCount, idle: this.db.pool.idleCount, waiting: this.db.pool.waitingCount },
      role: this.config.appRole,
    });
  }

  private authorize(header: string | string[] | undefined): void {
    const token = this.config.metricsToken;
    if (!token) {
      if (this.config.production) {
        throw new ForbiddenException('set METRICS_TOKEN to enable /metrics in production');
      }
      return;
    }
    const value = Array.isArray(header) ? header[0] : header;
    const presented = (value ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!presented || !timingSafeEqualStr(presented, token)) {
      throw new UnauthorizedException('metrics token required');
    }
  }

  private async readDbGauges(): Promise<DbGauges> {
    const [runs, ledger, audit, sessions] = await Promise.all([
      this.db.query<{ connection: string; status: string; finished_at: Date | null; last_success: Date | null }>(
        `SELECT DISTINCT ON (connection) connection, status, finished_at,
                (SELECT max(finished_at) FROM sync_runs s2
                  WHERE s2.connection = s.connection AND s2.status = 'success') AS last_success
           FROM sync_runs s
          ORDER BY connection, started_at DESC`,
      ),
      this.db.one<{ n: string; stale: string }>(
        `SELECT count(*)::text AS n, count(*) FILTER (WHERE formula_version <> $1)::text AS stale FROM ticket_scores`,
        [FORMULA_VERSION],
      ),
      this.db.one<{ n: string }>(`SELECT count(*)::text AS n FROM audit_log`),
      this.db.one<{ n: string }>(`SELECT count(*)::text AS n FROM sessions WHERE expires_at > now()`),
    ]);
    const ts = (d: Date | null) => (d ? new Date(d).getTime() / 1000 : null);
    return {
      syncRuns: runs.map((r) => ({
        connection: r.connection,
        status: r.status,
        finishedAt: ts(r.finished_at),
        lastSuccessAt: ts(r.last_success),
      })),
      ledgerTickets: Number(ledger?.n ?? 0),
      ledgerStale: Number(ledger?.stale ?? 0),
      auditRows: Number(audit?.n ?? 0),
      activeSessions: Number(sessions?.n ?? 0),
    };
  }
}

export function renderMetrics(input: {
  db: DbGauges | null;
  pool: { total: number; idle: number; waiting: number };
  role: string;
}): string {
  const mem = process.memoryUsage();
  const lines: string[] = [];
  const gauge = (name: string, help: string, samples: [string, number][]) => {
    lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
    for (const [labels, value] of samples) {
      lines.push(`${name}${labels} ${Number.isFinite(value) ? value : 0}`);
    }
  };

  gauge('manday_build_info', 'Constant 1 with build labels.', [
    [`{formula_version="${FORMULA_VERSION}",node="${process.version}",role="${input.role}"}`, 1],
  ]);
  gauge('process_resident_memory_bytes', 'Resident memory size in bytes.', [['', mem.rss]]);
  gauge('nodejs_heap_used_bytes', 'V8 heap used in bytes.', [['', mem.heapUsed]]);
  gauge('process_uptime_seconds', 'Process uptime in seconds.', [['', Math.round(process.uptime())]]);
  gauge('nodejs_eventloop_lag_p99_seconds', 'Event loop delay p99 in seconds.', [
    ['', loopDelay.percentile(99) / 1e9],
  ]);
  gauge('db_pool_connections', 'Postgres pool connections by state.', [
    ['{state="total"}', input.pool.total],
    ['{state="idle"}', input.pool.idle],
    ['{state="waiting"}', input.pool.waiting],
  ]);
  lines.push(...renderHttpHistogram());

  if (input.db) {
    gauge(
      'manday_sync_last_run_success',
      '1 if the latest sync run per connection succeeded, 0 if it failed or is running.',
      input.db.syncRuns.map((r) => [`{connection="${r.connection}"}`, r.status === 'success' ? 1 : 0]),
    );
    gauge(
      'manday_sync_last_success_timestamp_seconds',
      'Unix time of the last successful sync per connection.',
      input.db.syncRuns
        .filter((r) => r.lastSuccessAt !== null)
        .map((r) => [`{connection="${r.connection}"}`, r.lastSuccessAt!]),
    );
    gauge('manday_score_ledger_tickets', 'Tickets in the server Score Ledger.', [['', input.db.ledgerTickets]]);
    gauge('manday_score_ledger_stale_tickets', 'Ledger rows on an older formula version.', [
      ['', input.db.ledgerStale],
    ]);
    gauge('manday_audit_log_rows', 'Rows in the append-only audit log.', [['', input.db.auditRows]]);
    gauge('manday_active_sessions', 'Unexpired login sessions.', [['', input.db.activeSessions]]);
  }
  gauge('manday_metrics_db_up', '1 if the database gauges could be read.', [['', input.db ? 1 : 0]]);
  return `${lines.join('\n')}\n`;
}
