import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { periodBounds, previousMonthKey } from '../../../shared/domain/kpi-snapshot';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { readConfig } from '../../src/config';
import { Db } from '../../src/db/db.service';
import { KpiSnapshotService } from '../../src/kpi/kpi-snapshot.service';
import { Client, resetDatabase, startApi, stopApi, testDatabaseUrl, waitForLedger } from './harness';

const ADMIN = 'chanachai';
const LEAD = 'watchara';
const PERIOD = previousMonthKey(todayInBangkok());

interface CaptureResult {
  ok: boolean;
  locked?: boolean;
  count?: number;
  message?: string;
}

describe('e2e: a locked period keeps its scores', () => {
  let api: ChildProcess | undefined;
  let db: Db;
  let kpi: KpiSnapshotService;
  const admin = new Client();
  const lead = new Client();

  before(async () => {
    const url = testDatabaseUrl();
    await resetDatabase(url);
    api = await startApi(url);
    await admin.login(ADMIN);
    await lead.login(LEAD);
    await waitForLedger(admin);
    const config = readConfig({ DATABASE_URL: url });
    db = new Db(config);
    kpi = new KpiSnapshotService(db, config);
  });

  after(async () => {
    await db?.onModuleDestroy();
    await stopApi(api);
  });

  const capture = async (who: Client, extra: object = {}) =>
    (await who.post<CaptureResult>('/api/kpi-snapshots/capture', { periodType: 'month', periodKey: PERIOD, ...extra }))
      .body;
  /** Marks every stored score, so any rewrite shows. */
  const mark = () => db.query(`UPDATE kpi_snapshots SET nickname = 'LOCKED' WHERE period_key = $1`, [PERIOD]);
  const counts = async () =>
    db.one<{ total: number; kept: number }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE nickname = 'LOCKED')::int AS kept
         FROM kpi_snapshots WHERE period_key = $1`,
      [PERIOD],
    );

  it('refuses while a score review of that period is pending, whichever page asks', async () => {
    const bounds = periodBounds('month', PERIOD);
    const ticket = await db.one<{ id: string }>(
      `SELECT id FROM work_items WHERE closed AND closed_on >= $1 AND closed_on < $2 ORDER BY id LIMIT 1`,
      [bounds.startOn, bounds.endOnExclusive],
    );
    assert.ok(ticket, 'the seed has a ticket closed in the period');
    await db.query(
      `INSERT INTO ticket_disputes (id, dispute_code, ticket_id, requester_id, requested_flag, reason, score_before, score_projected)
       VALUES ('d-lock', 'D-LOCK', $1, $2, 'other', 'test', 50, 80)`,
      [ticket.id, LEAD],
    );
    const refused = await capture(lead);
    assert.equal(refused.ok, false);
    assert.match(refused.message ?? '', /คำขอทบทวนคะแนน/);
    assert.equal((await capture(admin, { replace: true, reason: 'late fix' })).ok, false);
    assert.equal((await counts())!.total, 0);
    await db.query(`DELETE FROM ticket_disputes WHERE id = 'd-lock'`);
  });

  it('locks a period once and refuses to lock it again', async () => {
    const first = await capture(lead);
    assert.equal(first.ok, true, first.message);
    await mark();
    const again = await capture(lead);
    assert.equal(again.ok, false);
    assert.equal(again.locked, true);
    const { total, kept } = (await counts())!;
    assert.equal(total, first.count);
    assert.equal(kept, total);
  });

  it('is skipped by the monthly job', async () => {
    await kpi.scheduledCapture();
    const { total, kept } = (await counts())!;
    assert.ok(total > 0);
    assert.equal(kept, total);
  });

  it('shows on the checklist who locked it', async () => {
    const res = await admin.get<{ locked: { capturedBy: string } | null }>(
      `/api/kpi-snapshots/preflight?periodType=month&periodKey=${PERIOD}`,
    );
    assert.equal(res.body.locked?.capturedBy, LEAD);
  });

  it('can be replaced only by an admin who gives a reason', async () => {
    assert.equal((await capture(lead, { replace: true, reason: 'late fix' })).ok, false);
    assert.equal((await capture(admin, { replace: true, reason: '  ' })).ok, false);
    assert.equal((await counts())!.kept, (await counts())!.total);

    const replaced = await capture(admin, { replace: true, reason: 'late fix' });
    assert.equal(replaced.ok, true, replaced.message);
    assert.equal((await counts())!.kept, 0);
    const audit = await db.one<{ detail: { reason: string; previous: Record<string, number> } }>(
      `SELECT detail FROM audit_log WHERE action = 'kpi_snapshot.replace' ORDER BY id DESC LIMIT 1`,
    );
    assert.equal(audit?.detail.reason, 'late fix');
    assert.equal(Object.keys(audit?.detail.previous ?? {}).length, replaced.count);
  });

  it('is still captured by the monthly job when nobody locked it', async () => {
    await db.query('DELETE FROM kpi_snapshots WHERE period_key = $1', [PERIOD]);
    await kpi.scheduledCapture();
    assert.ok((await counts())!.total > 0);
  });
});
