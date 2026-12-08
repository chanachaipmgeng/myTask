import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AccessPersonInput,
  deriveAccess,
  OP_ADMIN_ROLE_LABEL,
  PersonRoleGrant,
  planAccessChanges,
} from '../../../shared/domain/access-from-roles';
import { applyAccessFromMyProject } from '../../src/data/access-from-myproject.repo';
import type { Queryable } from '../../src/db/db.service';

const grant = (roleName: string, baseAccess: PersonRoleGrant['baseAccess'], projectId: number, viaGroup?: string) => ({
  roleName,
  baseAccess,
  projectId,
  viaGroup: viaGroup ?? null,
});

test('deriveAccess takes the highest role across projects', () => {
  const derived = deriveAccess([
    grant('31 Programmer and Tester', 'member', 1),
    grant('10 Project Managers', 'manager', 2),
    grant('10 Project Managers', 'manager', 3),
    grant('11 Project Co-Ordinator', 'lead', 4),
  ]);
  assert.equal(derived.access, 'manager');
  assert.equal(derived.fromRole, '10 Project Managers');
  assert.equal(derived.projectCount, 2);
  assert.equal(derived.viaGroup, null);
});

test('deriveAccess: no role is member; group-only grant names the group; myProject admin flag wins', () => {
  assert.deepEqual(deriveAccess([]), { access: 'member', fromRole: null, projectCount: 0, viaGroup: null });
  const viaGroup = deriveAccess([grant('20 Service Manager', 'manager', 7, 'OP-CS01 Customers Service')]);
  assert.equal(viaGroup.viaGroup, 'OP-CS01 Customers Service');
  const admin = deriveAccess([grant('31 Programmer and Tester', 'member', 1)], true);
  assert.equal(admin.access, 'admin');
  assert.equal(admin.fromRole, OP_ADMIN_ROLE_LABEL);
});

test('planAccessChanges leaves people set by hand alone and lists only real changes', () => {
  const people: AccessPersonInput[] = [
    { id: 'a', nickname: 'A', access: 'admin', accessSource: 'manual', opAdmin: false, active: true },
    { id: 'b', nickname: 'B', access: 'member', accessSource: 'myproject', opAdmin: false, active: true },
    { id: 'c', nickname: 'C', access: 'lead', accessSource: 'myproject', opAdmin: false, active: true },
    { id: 'd', nickname: 'D', access: 'member', accessSource: 'myproject', opAdmin: false, active: true },
  ];
  const grants = new Map<string, PersonRoleGrant[]>([
    ['a', []],
    ['b', [grant('10 Project Managers', 'manager', 1)]],
    ['c', []],
    ['d', [grant('31 Programmer and Tester', 'member', 1)]],
  ]);
  const plan = planAccessChanges(people, grants);
  assert.equal(plan.manualCount, 1);
  assert.equal(plan.followingCount, 3);
  assert.deepEqual(
    plan.changes.map((c) => [c.personId, c.current, c.next]),
    [
      ['b', 'member', 'manager'],
      ['c', 'lead', 'member'],
    ],
  );
  assert.deepEqual(plan.countsByAccess, { admin: 0, executive: 0, manager: 1, lead: 0, member: 2 });
});

test('applyAccessFromMyProject updates only following people and signs changed people out', async () => {
  const updates: unknown[][] = [];
  const sessionsDeleted: string[] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('FROM project_memberships')) {
        return [
          { person_id: 'b', role_name: '00 General Manager', base_access: 'executive', project_id: 5, via_group: null },
          { person_id: 'a', role_name: '00 General Manager', base_access: 'executive', project_id: 5, via_group: null },
        ];
      }
      if (sql.includes('FROM people ORDER BY nickname')) {
        return [
          { id: 'a', nickname: 'A', access: 'admin', access_source: 'manual', op_admin: false, active: true },
          { id: 'b', nickname: 'B', access: 'member', access_source: 'myproject', op_admin: false, active: true },
        ];
      }
      if (sql.startsWith('UPDATE people SET access')) {
        updates.push(params);
        return [];
      }
      if (sql.includes('DELETE FROM sessions')) {
        sessionsDeleted.push(String(params[0]));
        return [];
      }
      return [];
    },
  } as unknown as Queryable;

  const changes = await applyAccessFromMyProject(db);
  assert.deepEqual(
    changes.map((c) => [c.personId, c.next]),
    [['b', 'executive']],
  );
  assert.deepEqual(updates, [['b', 'executive']]);
  assert.deepEqual(sessionsDeleted, ['b']);
});
