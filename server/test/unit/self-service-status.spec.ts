import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AccessRole } from '../../../shared/domain/models';
import { DataSourcesController } from '../../src/api/data-sources.controller';
import { GovernanceController } from '../../src/api/governance.controller';
import { AuthGuard } from '../../src/auth/auth.guard';
import type { DataSourceRow } from '../../src/data/data-sources.repo';
import type { Queryable } from '../../src/db/db.service';

/** Runs the real AuthGuard (real Reflector) against a controller method's metadata. */
async function guardAllows(access: AccessRole, cls: object, handler: unknown, method = 'GET'): Promise<boolean> {
  const auth = { userFromRequest: async () => ({ person: { id: 'p1' }, access }) };
  const guard = new AuthGuard(auth as never, new Reflector());
  const req = { method, path: '/api/x', cookies: { manday_session: 't' } };
  const ctx = {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => req }),
  };
  return guard.canActivate(ctx as never);
}

function sourceRow(over: Partial<DataSourceRow>): DataSourceRow {
  return {
    id: 'hr-leaves',
    kind: 'leaves',
    name: 'HRPlus leaves',
    endpoint_url: 'https://hr.internal.example/api/leaves?secret=1',
    token_enc: 'enc:SUPER-SECRET-TOKEN',
    enabled: true,
    auto_sync: true,
    last_sync_at: null,
    last_status: null,
    last_message: 'upstream said: https://hr.internal.example failed',
    updated_by: 'admin1',
    updated_at: null,
    ...over,
  };
}

function fakeDb(rows: DataSourceRow[]): Queryable {
  return {
    query: async (sql: string, params?: unknown[]) => {
      if (/FROM people/.test(sql)) return [{ n: '3' }] as never;
      if (/FROM hr_leave_records/.test(sql)) return [{ n: '1' }] as never;
      assert.match(sql, /FROM data_sources/);
      return (params?.[0] ? rows.filter((r) => r.kind === params[0]) : rows) as never;
    },
  } as unknown as Queryable;
}

describe('GET /api/data-sources/leaves/sync-status', () => {
  const handler = DataSourcesController.prototype.leaveSyncStatus;

  it('is open to every signed-in role, while the full source list stays admin-only', async () => {
    for (const role of ['member', 'lead', 'manager', 'executive', 'admin'] as AccessRole[]) {
      assert.equal(await guardAllows(role, DataSourcesController, handler), true, role);
    }
    await assert.rejects(
      guardAllows('member', DataSourcesController, DataSourcesController.prototype.list),
      ForbiddenException,
    );
  });

  it('reports the latest enabled leave sync and never returns URLs, tokens, names or messages', async () => {
    const rows = [
      sourceRow({ id: 'a', last_sync_at: new Date('2026-12-10T01:00:00Z'), last_status: 'ok' }),
      sourceRow({ id: 'b', last_sync_at: '2026-12-12T03:00:00.000Z', last_status: 'error' }),
      sourceRow({ id: 'off', enabled: false, last_sync_at: '2026-12-13T00:00:00.000Z', last_status: 'ok' }),
      sourceRow({ id: 'hol', kind: 'holidays', last_sync_at: '2026-12-14T00:00:00.000Z', last_status: 'ok' }),
    ];
    const controller = new DataSourcesController(fakeDb(rows) as never, {} as never, {} as never);
    const res = await controller.leaveSyncStatus();
    assert.deepEqual(res, {
      ok: true,
      lastSyncAt: '2026-12-12T03:00:00.000Z',
      sourceCount: 2,
      lastStatus: 'error',
      unmappedPeople: 3,
      hrEmployeeCodes: 1,
    });
    const json = JSON.stringify(res);
    for (const secret of ['hr.internal', 'SUPER-SECRET', 'HRPlus', 'upstream', 'admin1']) {
      assert.ok(!json.includes(secret), `leaked ${secret}`);
    }
    assert.deepEqual(Object.keys(res).sort(), ['hrEmployeeCodes', 'lastStatus', 'lastSyncAt', 'ok', 'sourceCount', 'unmappedPeople']);
  });

  it('returns nulls when no leave source has synced', async () => {
    const controller = new DataSourcesController(fakeDb([sourceRow({})]) as never, {} as never, {} as never);
    assert.deepEqual(await controller.leaveSyncStatus(), {
      ok: true,
      lastSyncAt: null,
      sourceCount: 1,
      lastStatus: null,
      unmappedPeople: 3,
      hrEmployeeCodes: 1,
    });
  });
});

describe('GET /api/privacy/retention', () => {
  const config = {
    privacy: { retentionDays: { audit: 2555, scoreHistory: 1825, syncRuns: 180, feedback: 730 } },
    tokenEncKey: 'k'.repeat(64),
  };

  it('is open to a member', async () => {
    assert.equal(await guardAllows('member', GovernanceController, GovernanceController.prototype.retentionPolicy), true);
  });

  it('returns the configured day counts only', () => {
    const controller = new GovernanceController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      config as never,
    );
    const res = controller.retentionPolicy();
    assert.deepEqual(res, { ok: true, retentionDays: 1825, auditDays: 2555 });
    assert.ok(!JSON.stringify(res).includes('k'.repeat(8)));
  });
});
