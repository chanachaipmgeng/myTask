import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { describe, it } from 'node:test';
import {
  applyMasterStatusToTicketPatch,
  buildMasterMapperRules,
  extractRoleCode,
  hasModulePermission,
  inferBaseAccessFromOpRole,
  inferPriorityRank,
  inferStatusSemantics,
  isUserMemberOfProject,
  parseOpPrincipalHref,
  resolveEffectiveMasterRolePermissions,
  resolveEffectiveUserPermissions,
  resolvePersonProjectRoles,
} from '../../../shared/domain/master-registry';
import { DEFAULT_RBAC_MATRIX, RBAC_MODULES } from '../../../shared/domain/rbac';
import { MasterDataController } from '../../src/api/master-data.controller';
import { syncProjectMembershipsFromOpenProject } from '../../src/data/project-memberships.repo';
import type { Db } from '../../src/db/db.service';
import {
  DEFAULT_OPENPROJECT_MAPPING,
  mapWorkPackage,
} from '../../src/integrations/openproject/openproject.mapper';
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

    const controller = new MasterDataController(mockDb, {} as OpenProjectSyncService, { invalidateCache() {} } as never);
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

  it('parseOpPrincipalHref parses OpenProject user & group links cleanly', () => {
    assert.deepEqual(parseOpPrincipalHref('/api/v3/users/42'), {
      principalType: 'user',
      opPrincipalId: 42,
    });
    assert.deepEqual(parseOpPrincipalHref('/api/v3/groups/196?expand=1'), {
      principalType: 'group',
      opPrincipalId: 196,
    });
    assert.equal(parseOpPrincipalHref('/api/v3/projects/5'), null);
    assert.equal(parseOpPrincipalHref(''), null);
  });

  it('buildMasterMapperRules & mapWorkPackage honor Master Registry scoringCategory, defaultTrack, fairCutoff, and reopen', () => {
    const masterRules = buildMasterMapperRules({
      types: [
        {
          id: 'type-op-99',
          opTypeId: 99,
          name: 'Custom UX Research',
          color: '#7c3aed',
          isMilestone: false,
          scoringCategory: 'Spike',
          defaultTrack: 'UXBA',
          active: true,
          sortOrder: 10,
          source: 'openproject',
        },
      ],
      statuses: [
        {
          id: 'st-op-201',
          opStatusId: 201,
          name: '*Ready QA Custom',
          color: '#0ea5e9',
          isClosed: false,
          stageBucket: 'In Progress',
          isFairCutoff: true,
          isReopenTrigger: false,
          active: true,
          sortOrder: 10,
          source: 'openproject',
        },
        {
          id: 'st-op-202',
          opStatusId: 202,
          name: '*QA Returned Custom',
          color: '#ef4444',
          isClosed: false,
          stageBucket: 'In Progress',
          isFairCutoff: false,
          isReopenTrigger: true,
          active: true,
          sortOrder: 20,
          source: 'openproject',
        },
      ],
    });

    const mapped = mapWorkPackage(
      {
        id: 88001,
        subject: 'Research UX flow',
        estimatedTime: 'PT6H',
        spentTime: 'PT3H',
        dueDate: '2026-12-10',
        _links: {
          project: { href: '/api/v3/projects/demo', title: 'Demo' },
          type: { href: '/api/v3/types/99', title: 'Custom UX Research' },
          status: { href: '/api/v3/statuses/201', title: '*Ready QA Custom' },
        },
      },
      {
        mapping: DEFAULT_OPENPROJECT_MAPPING,
        hoursPerMd: 6,
        personByOpUser: new Map(),
        spentHours: new Map(),
        today: '2026-12-03',
        masterRules,
        activities: [
          {
            createdAt: '2026-12-02T03:00:00Z',
            details: [{ raw: 'Status changed from Open to *Ready QA Custom' }],
          },
          {
            createdAt: '2026-12-03T04:00:00Z',
            details: [{ raw: 'Status changed from *Ready QA Custom to *QA Returned Custom' }],
          },
        ],
      },
    );

    assert.equal(mapped.type, 'Spike');
    assert.equal(mapped.track, 'UXBA');
    assert.equal(mapped.readyForQaAt, '2026-12-02');
    assert.equal(mapped.reopenCount, 1);
  });

  it('applyMasterStatusToTicketPatch resolves stageBucket and flags case-insensitively', () => {
    const statuses = [
      {
        id: 'st-op-8',
        opStatusId: 8,
        name: '*Developed',
        color: null,
        isClosed: false,
        stageBucket: 'Ready for QA' as const,
        isFairCutoff: true,
        isReopenTrigger: false,
        active: true,
        sortOrder: 10,
        source: 'openproject' as const,
      },
      {
        id: 'st-op-12',
        opStatusId: 12,
        name: 'Completed/Closed',
        color: null,
        isClosed: true,
        stageBucket: 'Done' as const,
        isFairCutoff: false,
        isReopenTrigger: false,
        active: true,
        sortOrder: 20,
        source: 'openproject' as const,
      },
    ];

    const qaPatch = applyMasterStatusToTicketPatch(statuses, ' *developed ');
    assert.equal(qaPatch?.workflowStatus, 'Ready for QA');
    assert.equal(qaPatch?.isFairCutoff, true);
    assert.equal(qaPatch?.isClosed, false);

    const closedPatch = applyMasterStatusToTicketPatch(statuses, 'completed/closed');
    assert.equal(closedPatch?.workflowStatus, 'Done');
    assert.equal(closedPatch?.isClosed, true);

    assert.equal(applyMasterStatusToTicketPatch(statuses, 'Unknown Status'), null);
  });

  it('syncProjectMembershipsFromOpenProject smart-merges users/groups and preserves local rows', async () => {
    const stored: {
      id: string;
      op_membership_id: number | null;
      project_id: number;
      project_identifier: string;
      principal_type: string;
      person_id: string | null;
      group_id: string | null;
      op_principal_id: number | null;
      principal_name: string;
      role_ids: string[];
      source: string;
      updated_at: string;
    }[] = [
      {
        id: 'pm-local-keep',
        op_membership_id: null,
        project_id: 10,
        project_identifier: 'demo',
        principal_type: 'user',
        person_id: 'chanachai',
        group_id: null,
        op_principal_id: 5,
        principal_name: 'ชนะชัย',
        role_ids: ['role-op-15'],
        source: 'local',
        updated_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'pm-op-999',
        op_membership_id: 999,
        project_id: 10,
        project_identifier: 'demo',
        principal_type: 'user',
        person_id: null,
        group_id: null,
        op_principal_id: 999,
        principal_name: 'Stale OP User',
        role_ids: [],
        source: 'openproject',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];

    const mockDb = {
      query: async (sql: string, params: unknown[] = []) => {
        const s = sql.toUpperCase();
        if (s.includes('FROM PEOPLE WHERE OPENPROJECT_USER_ID')) {
          return [{ id: 'chanachai', openproject_user_id: 5, nickname: 'ชนะชัย', full_name: 'ชนะชัย โอตพิมพ์' }];
        }
        if (s.includes('FROM MASTER_GROUPS WHERE OP_GROUP_ID')) {
          return [{ id: 'grp-op-196', op_group_id: 196, name: 'RD-FrontEnd' }];
        }
        if (s.includes('FROM MASTER_ROLES')) {
          return [
            { id: 'role-op-15', op_role_id: 15, name: '30 Development Manager', code: '30', base_access: 'manager' },
            { id: 'role-op-16', op_role_id: 16, name: '31 Programmer and Tester', code: '31', base_access: 'member' },
          ];
        }
        if (s.includes('SELECT ID FROM PROJECT_MEMBERSHIPS')) {
          const opId = params[0] as number;
          const hit = stored.find((m) => m.op_membership_id === opId);
          return hit ? [{ id: hit.id }] : [];
        }
        if (s.startsWith('INSERT INTO PROJECT_MEMBERSHIPS')) {
          stored.push({
            id: params[0] as string,
            op_membership_id: params[1] as number,
            project_id: params[2] as number,
            project_identifier: params[3] as string,
            principal_type: params[4] as string,
            person_id: params[5] as string | null,
            group_id: params[6] as string | null,
            op_principal_id: params[7] as number | null,
            principal_name: params[8] as string,
            role_ids: params[9] as string[],
            source: 'openproject',
            updated_at: new Date().toISOString(),
          });
          return [];
        }
        if (s.startsWith('DELETE FROM PROJECT_MEMBERSHIPS')) {
          const seen = new Set(params[1] as number[]);
          const removed: { id: string }[] = [];
          for (let i = stored.length - 1; i >= 0; i--) {
            const row = stored[i]!;
            if (row.source === 'openproject' && row.op_membership_id != null && !seen.has(row.op_membership_id)) {
              removed.push({ id: row.id });
              stored.splice(i, 1);
            }
          }
          return removed;
        }
        if (s.includes('FROM PROJECT_MEMBERSHIPS M')) {
          return stored.map((row) => ({ ...row, group_member_count: row.group_id ? 5 : 0 }));
        }
        return [];
      },
      tx: async (fn: (tx: Db) => Promise<unknown>) => fn(mockDb as unknown as Db),
    } as unknown as Db;

    const result = await syncProjectMembershipsFromOpenProject(mockDb, {
      projectId: 10,
      projectIdentifier: 'demo',
      memberships: [
        {
          id: 501,
          _links: {
            principal: { href: '/api/v3/groups/196', title: 'RD-FrontEnd' },
            roles: [{ href: '/api/v3/roles/16', title: '31 Programmer and Tester' }],
          },
        },
      ],
    });

    assert.equal(result.synced, 1);
    assert.equal(result.removed, 1);
    assert.equal(result.memberships.some((m) => m.id === 'pm-local-keep'), true);
    assert.equal(result.memberships.some((m) => m.id === 'pm-op-999'), false);
    const grp = result.memberships.find((m) => m.id === 'pm-op-501');
    assert.equal(grp?.principalType, 'group');
    assert.equal(grp?.groupId, 'grp-op-196');
    assert.deepEqual(grp?.roleIds, ['role-op-16']);
  });

  it('Phase 3: resolves project membership via user & group and merges 13x7 role overrides dynamically', () => {
    const masterRoles = [
      {
        id: 'role-op-6',
        opRoleId: 6,
        name: '10 Project Managers',
        code: '10',
        baseAccess: 'manager' as const,
        description: '',
        active: true,
        sortOrder: 10,
        source: 'openproject' as const,
        overrideCount: 1,
      },
      {
        id: 'role-op-16',
        opRoleId: 16,
        name: '31 Programmer and Tester',
        code: '31',
        baseAccess: 'member' as const,
        description: '',
        active: true,
        sortOrder: 20,
        source: 'openproject' as const,
        overrideCount: 1,
      },
    ];

    const memberships = [
      {
        id: 'pm-op-1',
        projectId: 6,
        projectIdentifier: 'full-test',
        principalType: 'group' as const,
        groupId: 'grp-op-196',
        principalName: 'RD-FrontEnd',
        roleIds: ['role-op-16'],
        roles: [{ id: 'role-op-16', name: '31 Programmer and Tester', code: '31', baseAccess: 'member' as const }],
        source: 'openproject' as const,
      },
      {
        id: 'pm-op-2',
        projectId: 6,
        projectIdentifier: 'full-test',
        principalType: 'user' as const,
        personId: 'dev_a',
        principalName: 'Dev A',
        roleIds: ['role-op-6'],
        roles: [{ id: 'role-op-6', name: '10 Project Managers', code: '10', baseAccess: 'manager' as const }],
        source: 'openproject' as const,
      },
    ];

    assert.equal(isUserMemberOfProject('dev_a', ['grp-op-196'], memberships), true);
    assert.equal(isUserMemberOfProject('dev_b', ['grp-op-196'], memberships), true);
    assert.equal(isUserMemberOfProject('outsider', ['grp-other'], memberships), false);

    const roles = resolvePersonProjectRoles('dev_a', ['grp-op-196'], memberships, masterRoles);
    assert.equal(roles.length, 2);
    assert.equal(roles.some((r) => r.via === 'group' && r.groupName === 'RD-FrontEnd'), true);
    assert.equal(roles.some((r) => r.via === 'user' && r.roleId === 'role-op-6'), true);

    const effective = resolveEffectiveUserPermissions({
      personId: 'dev_a',
      accountAccess: 'member',
      groupIds: ['grp-op-196'],
      groupNames: ['RD-FrontEnd'],
      projectId: 6,
      projectMemberships: memberships,
      masterRoles,
      masterRoleOverrides: [
        {
          roleId: 'role-op-6',
          moduleKey: 'org_projects',
          canView: true,
          canCreate: false,
          canEdit: true,
          canDelete: false,
          canApprove: false,
          canSync: true,
          canExport: false,
          isOverride: true,
        },
      ],
      baseMatrix: DEFAULT_RBAC_MATRIX,
    });

    assert.equal(effective.highestRoleAccess, 'manager');
    assert.equal(hasModulePermission(effective.modules, 'org_projects', 'canEdit'), true);
    assert.equal(hasModulePermission(effective.modules, 'org_projects', 'canSync'), true);
    assert.equal(hasModulePermission(effective.modules, 'rbac_security', 'canEdit'), false);
  });
});
