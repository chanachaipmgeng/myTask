import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderMetrics } from '../../src/api/metrics.controller';
import { JsonLogger, loggerFor } from '../../src/common/json-logger';
import { observeHttp, renderHttpHistogram, resetHttpSeriesForTest } from '../../src/common/observability';
import { resetOpsAlertCooldownForTest, sendOpsAlert } from '../../src/common/ops-alert';
import {
  formatTraceparent,
  outgoingTraceHeaders,
  parseTraceparent,
  runWithContext,
} from '../../src/common/request-context';
import { readConfig } from '../../src/config';
import { Db } from '../../src/db/db.service';

describe('P2 observability - trace context', () => {
  it('parses valid W3C traceparent headers and rejects bad ones', () => {
    const tp = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    assert.deepEqual(parseTraceparent(tp), {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      parentSpanId: '00f067aa0ba902b7',
    });
    assert.equal(parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01'), null);
    assert.equal(parseTraceparent('garbage'), null);
    assert.equal(parseTraceparent(undefined), null);
    assert.equal(formatTraceparent('a'.repeat(32), 'b'.repeat(16)), `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`);
  });

  it('forwards the current trace on outgoing calls only inside a request', () => {
    assert.deepEqual(outgoingTraceHeaders(), {});
    runWithContext({ requestId: 'req-1', traceId: 'c'.repeat(32), spanId: 'd'.repeat(16) }, () => {
      const headers = outgoingTraceHeaders();
      assert.equal(headers['x-request-id'], 'req-1');
      assert.match(headers['traceparent']!, new RegExp(`^00-${'c'.repeat(32)}-[0-9a-f]{16}-01$`));
    });
  });
});

describe('P2 observability - metrics', () => {
  it('stays bounded and never recurses under many distinct methods and routes (DoS regression)', () => {
    resetHttpSeriesForTest();
    // The reported attack: ~400 distinct methods against unmatched paths filled the map and
    // the overflow path recursed until the stack blew. Use far more than the cap.
    for (let i = 0; i < 2_000; i++) {
      observeHttp(`M${i}`, `/api/x/${i}`, 404, 0.001);
      observeHttp('GET', `/api/route/${i}`, 200, 0.001);
    }
    const text = renderHttpHistogram().join('\n');
    const series = new Set(
      text.split('\n').filter((l) => l.startsWith('http_server_request_duration_seconds_count')),
    );
    assert.ok(series.size <= 400 + 8 * 10, `series bounded, got ${series.size}`);
    assert.ok(!/method="M\d+"/.test(text), 'unknown methods are folded into OTHER');
    assert.match(text, /method="OTHER",route="\/api\/x\/0"/);
    assert.match(text, /method="GET",route="other",status_class="2xx"\} \d+/);
  });

  it('renders a cumulative Prometheus histogram per route template', () => {
    resetHttpSeriesForTest();
    observeHttp('GET', '/api/scores/history/:ticketId', 200, 0.02);
    observeHttp('GET', '/api/scores/history/:ticketId', 200, 0.3);
    observeHttp('POST', '/api/auth/dev', 403, 0.001);
    const text = renderHttpHistogram().join('\n');
    const base = 'method="GET",route="/api/scores/history/:ticketId",status_class="2xx"';
    assert.ok(text.includes(`http_server_request_duration_seconds_bucket{${base},le="0.025"} 1`));
    assert.ok(text.includes(`http_server_request_duration_seconds_bucket{${base},le="0.5"} 2`));
    assert.ok(text.includes(`http_server_request_duration_seconds_bucket{${base},le="+Inf"} 2`));
    assert.ok(text.includes(`http_server_request_duration_seconds_count{${base}} 2`));
    assert.ok(text.includes('status_class="4xx"'));
  });

  it('exposes process, pool and business gauges in text format', () => {
    const text = renderMetrics({
      role: 'api',
      pool: { total: 4, idle: 3, waiting: 0 },
      db: {
        syncRuns: [{ connection: 'openproject', status: 'failed', finishedAt: 1, lastSuccessAt: 1_800_000_000 }],
        ledgerTickets: 54,
        ledgerStale: 0,
        auditRows: 10,
        activeSessions: 2,
      },
    });
    assert.match(text, /^# TYPE process_resident_memory_bytes gauge$/m);
    assert.match(text, /^db_pool_connections\{state="idle"\} 3$/m);
    assert.match(text, /^manday_sync_last_run_success\{connection="openproject"\} 0$/m);
    assert.match(text, /^manday_sync_last_success_timestamp_seconds\{connection="openproject"\} 1800000000$/m);
    assert.match(text, /^manday_score_ledger_tickets 54$/m);
    assert.match(text, /^manday_metrics_db_up 1$/m);
    assert.ok(text.endsWith('\n'));
    assert.match(renderMetrics({ role: 'api', pool: { total: 0, idle: 0, waiting: 0 }, db: null }), /manday_metrics_db_up 0/);
  });
});

describe('P2 observability - JSON logs', () => {
  it('writes one JSON object per line with context and request ids', () => {
    const lines: { line: string; isError: boolean }[] = [];
    const logger = new JsonLogger('manday-api', (line, isError) => lines.push({ line, isError }));
    runWithContext({ requestId: 'req-9', traceId: 'e'.repeat(32), spanId: 'f'.repeat(16) }, () => {
      logger.log('sync finished', 'OpenProjectSyncService');
    });
    logger.error('boom', 'stack-trace-here', 'ScoreLedgerService');
    const first = JSON.parse(lines[0]!.line);
    assert.equal(first.level, 'info');
    assert.equal(first.context, 'OpenProjectSyncService');
    assert.equal(first.requestId, 'req-9');
    assert.equal(first.traceId, 'e'.repeat(32));
    const second = JSON.parse(lines[1]!.line);
    assert.equal(second.level, 'error');
    assert.equal(second.stack, 'stack-trace-here');
    assert.equal(lines[1]!.isError, true);
  });

  it('uses JSON logs in production or with LOG_FORMAT=json', () => {
    const prev = process.env['LOG_FORMAT'];
    try {
      delete process.env['LOG_FORMAT'];
      assert.ok(loggerFor(true, 'x').logger instanceof JsonLogger);
      assert.equal(loggerFor(false, 'x').logger, undefined);
      process.env['LOG_FORMAT'] = 'json';
      assert.ok(loggerFor(false, 'x').logger instanceof JsonLogger);
      process.env['LOG_FORMAT'] = 'text';
      assert.equal(loggerFor(true, 'x').logger, undefined);
    } finally {
      if (prev === undefined) delete process.env['LOG_FORMAT'];
      else process.env['LOG_FORMAT'] = prev;
    }
  });
});

describe('P2 observability - ops alerts', () => {
  const fakeDb = (audits: string[]) =>
    ({
      query: async () => [],
      one: async () => null,
      audit: async (_actor: string | null, action: string) => {
        audits.push(action);
      },
    }) as unknown as Db;

  it('posts to Teams once per hour per key and audits every alert', async () => {
    resetOpsAlertCooldownForTest();
    const audits: string[] = [];
    const calls: string[] = [];
    const config = { ...readConfig({}), teams: { webhookUrl: 'https://teams.example/hook', defaultChannel: 'x' } };
    const fetchImpl = (async (url: string) => {
      calls.push(url);
      return new Response('1', { status: 200 });
    }) as unknown as typeof fetch;
    const alert = { key: 'openproject-sync', title: 't', detail: 'd' };
    assert.equal(await sendOpsAlert(fakeDb(audits), config, alert, 1_000, fetchImpl), 'sent');
    assert.equal(await sendOpsAlert(fakeDb(audits), config, alert, 2_000, fetchImpl), 'cooldown');
    assert.equal(await sendOpsAlert(fakeDb(audits), config, alert, 1_000 + 3_600_001, fetchImpl), 'sent');
    assert.equal(calls.length, 2);
    assert.deepEqual(audits, ['ops.alert', 'ops.alert']);
  });

  it('is a no-op when disabled and reports a missing webhook', async () => {
    resetOpsAlertCooldownForTest();
    const audits: string[] = [];
    const off = { ...readConfig({ OPS_ALERTS: 'false' }) };
    assert.equal(await sendOpsAlert(fakeDb(audits), off, { key: 'k', title: 't', detail: 'd' }), 'disabled');
    const noHook = { ...readConfig({}), teams: { webhookUrl: '', defaultChannel: 'x' } };
    assert.equal(await sendOpsAlert(fakeDb(audits), noHook, { key: 'k', title: 't', detail: 'd' }), 'no-webhook');
    assert.deepEqual(audits, ['ops.alert']);
  });
});
