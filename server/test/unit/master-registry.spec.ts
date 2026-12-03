import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { describe, it } from 'node:test';
import {
  extractRoleCode,
  inferBaseAccessFromOpRole,
  inferPriorityRank,
  inferStatusSemantics,
  resolveEffectiveMasterRolePermissions,
} from '../../../shared/domain/master-registry';
import { DEFAULT_RBAC_MATRIX, RBAC_MODULES } from '../../../shared/domain/rbac';
import { MasterDataController } from '../../src/api/master-data.controller';
import type { Db } from '../../src/db/db.service';
import type { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';

describe('Master Registry domain helpers & controller', () => {
  it('maps 22 myProject OpenProject role titles to baseAccess tiers accurately', () => {
    const cases: [string, string][] = [
      ['99 Global Administrator', 'admin'],
      ['98 myProject Administrator', 'admin'],
      ['00 General Manager', 'executive'],
      ['01 Management', 'executive'],
      ['10 Project Managers', 'manager'],
      ['20 Service Manager', 'manager'],
      ['30 Development Manager', 'manager'],
      ['40 Outsource Service Manager', 'manager'],
      ['11 Project Co-Ordinator', 'lead'],
      ['02 Sales Account Manager', 'lead'],
      ['31 Programmer and Tester', 'member'],
      ['32 Infrastructure/System Engineer', 'member'],
      ['21 Service Agents', 'member'],
      ['03 Accounting', 'member'],
      ['33 Programmer outsource', 'member'],
      ['41 Outsource Service Agent', 'member'],
      ['Work package editor', 'member'],
      ['Work package commenter', 'member'],
      ['Work package viewer', 'member'],
      ['XX Non member', 'member'],
      ['XX Anonymous', 'member'],
      ['customer_test', 'member'],
    ];
    for (const [name, expected] of cases) {
      assert.equal(inferBaseAccessFromOpRole(name), expected, `Role "${name}"`);
    }
    assert.equal(extractRoleCode('30 Development Manager'), '30');
    assert.equal(extractRoleCode('XX Anonymous'), 'XX');
    assert.equal(extractRoleCode('customer_test'), null);
  });

  it('infers status stageBucket, Fair Cutoff, Reopen Trigger, and *Not Use inactive defaults', () => {
    const dev = inferStatusSemantics('*Developed', false);
    assert.equal(dev.stageBucket, 'Ready for QA');
    assert.equal(dev.isFairCutoff, true);
    assert.equal(dev.isReopenTrigger, false);
    assert.equal(dev.active, true);

    const fail = inferStatusSemantics('*Test Failed and Re-Work', false);
    assert.equal(fail.stageBucket, 'Reopened');
    assert.equal(fail.isFairCutoff, false);
    assert.equal(fail.isReopenTrigger, true);
    assert.equal(fail.active, true);

    const closed = inferStatusSemantics('Completed/Closed', true);
    assert.equal(closed.stageBucket, 'Done');
    assert.equal(closed.active, true);

    for (const unused of ['*Not Use 1', '*Not Use 2', '*Not Use 3']) {
      const s = inferStatusSemantics(unused, false);
      assert.equal(s.active, false);
    }

    assert.equal(inferPriorityRank('Immediate'), 10);
    assert.equal(inferPriorityRank('High'), 20);
    assert.equal(inferPriorityRank('Normal'), 30);
    assert.equal(inferPriorityRank('Low'), 40);
  });

  it('merges base RBAC tier permissions with per-role module overrides cleanly', () => {
    const merged = resolveEffectiveMasterRolePermissions(
      { id: 'role-op-15', baseAccess: 'manager' },
      [
        {
          roleId: 'role-op-15',
          moduleKey: 'rbac_security',
          canView: true,
          canCreate: false,
          canEdit: true,
          canDelete: false,
          canApprove: false,
          canSync: false,
          canExport: false,
        },
      ],
      DEFAULT_RBAC_MATRIX,
    );

    assert.equal(merged.length, RBAC_MODULES.length);
    const rbacRow = merged.find((r) => r.moduleKey === 'rbac_security');
    assert.equal(rbacRow?.isOverride, true);
    assert.equal(rbacRow?.canEdit, true);

    const dashRow = merged.find((r) => r.moduleKey === 'dashboard');
    assert.equal(dashRow?.isOverride, false);
    assert.equal(dashRow?.canView, true);
  });

  it('MasterDataController handles snapshot, CRUD validation, audit logging, and permission reset', async () => {
    const audits: { actor: string | null; action: string; target: string | null }[] = [];
    const rolePermRows: Record<string, unknown>[] = [];
    const mockDb = {
      query: async (sql: string, params: unknown[] = []) => {
        const s = sql.toUpperCase();
        if (s.includes('FROM MASTER_GROUPS')) return [];
        if (s.includes('FROM MASTER_GROUP_MEMBERS')) return [];
        if (s.includes('FROM MASTER_TYPES') && s.startsWith('SELECT')) return [];
        if (s.includes('FROM MASTER_STATUSES') && s.startsWith('SELECT')) return [];
        if (s.includes('FROM MASTER_PRIORITIES') && s.startsWith('SELECT')) return [];
        if (s.includes('FROM MASTER_ROLES') && s.includes('WHERE R.ID = $1')) {
          return [
            {
              id: params[0],
              op_role_id: 15,
              name: '30 Development Manager',
              code: '30',
              base_access: 'manager',
              description: '',
              active: true,
              sort_order: 10,
              source: 'openproject',
              override_count: rolePermRows.length,
              updated_at: new Date().toISOString(),
            },
          ];
        }
        if (s.includes('FROM MASTER_ROLES') && s.startsWith('SELECT')) return [];
        if (s.includes('FROM MASTER_ROLE_PERMISSIONS')) return rolePermRows;
        if (s.includes('FROM RBAC_ROLE_PERMISSIONS')) return [];
        if (s.startsWith('DELETE FROM MASTER_ROLE_PERMISSIONS')) {
          rolePermRows.length = 0;
          return [];
        }
        if (s.startsWith('INSERT INTO MASTER_TYPES')) {
          return [
            {
              id: params[0],
              op_type_id: params[1],
              name: params[2],
              color: params[3],
              is_milestone: params[4],
              scoring_category: params[5],
              default_track: params[6],
              active: params[7],
              sort_order: params[8],
              source: params[9],
              updated_at: new Date().toISOString(),
            },
          ];
        }
        return [];
      },
      tx: async (fn: (tx: Db) => Promise<unknown>) => fn(mockDb as unknown as Db),
      audit: async (actorId: string | null, action: string, target: string | null) => {
        audits.push({ actor: actorId, action, target });
      },
    } as unknown as Db;

    const controller = new MasterDataController(mockDb, {} as OpenProjectSyncService);
    const adminReq = { authUser: { person: { id: 'chanachai' }, access: 'admin' } } as any;

    const snap = await controller.getAll(adminReq, '1');
    assert.equal(snap.ok, true);
    assert.deepEqual(snap.groups, []);

    await assert.rejects(() => controller.createType({ name: '   ' }, adminReq), BadRequestException);
    const created = await controller.createType(
      { name: 'DEV-NewType', scoringCategory: 'Feature', defaultTrack: 'RD' },
      adminReq,
    );
    assert.equal(created.ok, true);
    assert.equal(created.type.name, 'DEV-NewType');
    assert.equal(audits.some((a) => a.action === 'master_data.type.save'), true);

    const reset = await controller.clearRolePermissions('role-op-15', adminReq);
    assert.equal(reset.ok, true);
    assert.equal(reset.permissions.length, RBAC_MODULES.length);
    assert.equal(audits.some((a) => a.action === 'master_data.role.permissions_reset'), true);
  });
});
