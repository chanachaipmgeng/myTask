import test from 'node:test';
import assert from 'node:assert/strict';
import { managerCanEditPerson } from '../../../shared/domain/rbac';
import { OrgController } from '../../src/api/org.controller';

const teams = [
  { id: 'team-a', leadId: 'mgr' },
  { id: 'team-b', leadId: 'other' },
];

test('managerCanEditPerson: direct reports and members of teams the manager leads only', () => {
  assert.equal(managerCanEditPerson('mgr', { id: 'p1', managerId: 'mgr', teamId: 'team-b' }, teams), true);
  assert.equal(managerCanEditPerson('mgr', { id: 'p2', managerId: null, teamId: 'team-a' }, teams), true);
  assert.equal(managerCanEditPerson('mgr', { id: 'p3', managerId: 'other', teamId: 'team-b' }, teams), false);
  assert.equal(managerCanEditPerson('mgr', { id: 'p4' }, teams), false);
  assert.equal(managerCanEditPerson('mgr', { id: 'mgr', managerId: 'boss', teamId: 'team-a' }, teams), false);
  assert.equal(managerCanEditPerson('', { id: 'p1', managerId: '' }, teams), false);
});

test('PUT /api/org/people/:id: a manager cannot edit someone outside their line', async () => {
  const writes: string[] = [];
  const db = {
    query: async (sql: string) => {
      if (sql.startsWith('SELECT * FROM people WHERE id')) {
        return [{ id: 'p3', nickname: 'P3', full_name: 'P3', track: 'RD', level: 'Mid', team_id: 'team-b', manager_id: 'other', access: 'member', active: true }];
      }
      if (sql.startsWith('SELECT * FROM teams')) {
        return [
          { id: 'team-a', department_id: null, name: 'A', lead_id: 'mgr' },
          { id: 'team-b', department_id: null, name: 'B', lead_id: 'other' },
        ];
      }
      writes.push(sql);
      return [];
    },
  };
  const controller = new OrgController(db as never, {} as never, {} as never, {} as never);
  const result = (await controller.updatePerson('p3', { level: 'Senior' }, {
    authUser: { access: 'manager', person: { id: 'mgr' } },
  } as never)) as { ok: boolean; message?: string };
  assert.equal(result.ok, false);
  assert.match(result.message ?? '', /เฉพาะพนักงานที่รายงานตรง/);
  assert.deepEqual(writes, []);
});
