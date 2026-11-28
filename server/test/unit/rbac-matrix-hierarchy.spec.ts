import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AccessRole, Person } from '../../../shared/domain/models';
import {
  ALL_ROLES,
  DEFAULT_RBAC_MATRIX,
  hasPermission,
  RBAC_MODULES,
  RbacAction,
} from '../../../shared/domain/rbac';
import {
  computeEffectiveAllowedTeams,
  findSubordinatePersonIds,
  VisibilityConfig,
} from '../../../shared/domain/team-visibility';
import { canEditBoardPlanning, canMoveWorkflowByRole } from '../../../shared/domain/workflow';

describe('Phase 2: 5-Role RBAC Matrix & Manager Hierarchy', () => {
  const dummyVisibility: VisibilityConfig = {
    matrix: [{ sourceTeamId: 'team-backend', targetTeamId: 'team-frontend' }],
    userOverrides: { 'u-special': ['team-qa'] },
  };

  const sampleOrgPeople: Person[] = [
    {
      id: 'mgr-somchai',
      nickname: 'Somchai',
      fullName: 'Somchai Manager',
      role: 'Engineering Manager',
      level: 'Senior',
      track: 'IMP',
      plannedMd: 5,
      teamId: 'team-backend',
      access: 'manager',
      managerId: null, // Top of division
    },
    {
      id: 'lead-wichai',
      nickname: 'Wichai',
      fullName: 'Wichai Senior Lead',
      role: 'Senior Lead Dev',
      level: 'Senior',
      track: 'IMP',
      plannedMd: 5,
      teamId: 'team-backend',
      access: 'lead',
      managerId: 'mgr-somchai', // Reports to Somchai
    },
    {
      id: 'dev-mana',
      nickname: 'Mana',
      fullName: 'Mana Mid Dev',
      role: 'Software Engineer',
      level: 'Mid',
      track: 'IMP',
      plannedMd: 5,
      teamId: 'team-backend',
      access: 'member',
      managerId: 'lead-wichai', // Reports to Wichai
    },
    {
      id: 'dev-chujai',
      nickname: 'Chujai',
      fullName: 'Chujai Junior Dev',
      role: 'Junior Engineer',
      level: 'Junior',
      track: 'IMP',
      plannedMd: 5,
      teamId: 'team-backend',
      access: 'member',
      managerId: 'lead-wichai', // Reports to Wichai
    },
    {
      id: 'qa-suda',
      nickname: 'Suda',
      fullName: 'Suda QA Tester',
      role: 'QA Engineer',
      level: 'Mid',
      track: 'QA',
      plannedMd: 5,
      teamId: 'team-qa',
      access: 'member',
      managerId: 'mgr-somchai', // Direct report to Somchai across team
    },
    {
      id: 'exec-danai',
      nickname: 'Danai',
      fullName: 'Danai Director',
      role: 'Director of Technology',
      level: 'Senior',
      track: 'IMP',
      plannedMd: 0,
      teamId: null,
      access: 'executive',
      managerId: null,
    },
  ];

  it('verifies 5 roles defined in ALL_ROLES and 13 modules in RBAC_MODULES', () => {
    assert.deepEqual(ALL_ROLES, ['admin', 'executive', 'manager', 'lead', 'member']);
    assert.equal(RBAC_MODULES.length, 13);
    const moduleKeys = RBAC_MODULES.map((m) => m.key);
    assert.ok(moduleKeys.includes('dashboard'));
    assert.ok(moduleKeys.includes('work_tickets'));
    assert.ok(moduleKeys.includes('quality_qa'));
    assert.ok(moduleKeys.includes('git_mr'));
    assert.ok(moduleKeys.includes('org_people'));
    assert.ok(moduleKeys.includes('rbac_security'));
  });

  it('resolves recursive subordinate tree correctly (Manager -> Senior Lead -> Members)', () => {
    // 1. Manager Somchai subordinates: should include Wichai, Mana, Chujai, and Suda
    const somchaiSubs = findSubordinatePersonIds('mgr-somchai', sampleOrgPeople);
    assert.equal(somchaiSubs.has('lead-wichai'), true);
    assert.equal(somchaiSubs.has('dev-mana'), true);
    assert.equal(somchaiSubs.has('dev-chujai'), true);
    assert.equal(somchaiSubs.has('qa-suda'), true);
    assert.equal(somchaiSubs.size, 4);

    // 2. Senior Lead Wichai subordinates: should include Mana and Chujai only
    const wichaiSubs = findSubordinatePersonIds('lead-wichai', sampleOrgPeople);
    assert.equal(wichaiSubs.has('dev-mana'), true);
    assert.equal(wichaiSubs.has('dev-chujai'), true);
    assert.equal(wichaiSubs.has('qa-suda'), false);
    assert.equal(wichaiSubs.size, 2);

    // 3. Member Mana has no subordinates
    const manaSubs = findSubordinatePersonIds('dev-mana', sampleOrgPeople);
    assert.equal(manaSubs.size, 0);
  });

  it('enforces unrestricted organization scope for Executive and Admin in computeEffectiveAllowedTeams', () => {
    const adminUser = { id: 'admin-1', access: 'admin' as AccessRole };
    assert.equal(computeEffectiveAllowedTeams(adminUser, dummyVisibility), null);

    const execUser = { id: 'exec-danai', access: 'executive' as AccessRole };
    assert.equal(computeEffectiveAllowedTeams(execUser, dummyVisibility), null);

    const memberUser = { id: 'dev-mana', access: 'member' as AccessRole, teamId: 'team-backend' };
    const memberAllowed = computeEffectiveAllowedTeams(memberUser, dummyVisibility);
    assert.ok(Array.isArray(memberAllowed));
    assert.ok(memberAllowed.includes('team-backend'));
    assert.ok(memberAllowed.includes('team-frontend')); // from matrix
    assert.ok(!memberAllowed.includes('team-qa'));
  });

  it('enforces workflow transition rules for Manager, Executive, Lead, and Member', () => {
    // Admin, Manager, Lead can move between any workflow status including closing into Done
    assert.equal(canMoveWorkflowByRole('admin', 'Ready for QA', 'Done').ok, true);
    assert.equal(canMoveWorkflowByRole('manager', 'Ready for QA', 'Done').ok, true);
    assert.equal(canMoveWorkflowByRole('lead', 'Ready for QA', 'Done').ok, true);

    // Executive is read-only for board moves
    const execMove = canMoveWorkflowByRole('executive', 'In Progress', 'Ready for QA');
    assert.equal(execMove.ok, false);
    assert.match(execMove.message ?? '', /ผู้บริหาร/);

    // Member can move active work, but cannot close to Done or reopen Done
    assert.equal(canMoveWorkflowByRole('member', 'In Progress', 'Ready for QA').ok, true);
    const memberDone = canMoveWorkflowByRole('member', 'Ready for QA', 'Done');
    assert.equal(memberDone.ok, false);
    assert.match(memberDone.message ?? '', /หัวหน้าทีม/);

    // Board planning edit checks
    assert.equal(canEditBoardPlanning('admin'), true);
    assert.equal(canEditBoardPlanning('manager'), true);
    assert.equal(canEditBoardPlanning('lead'), true);
    assert.equal(canEditBoardPlanning('executive'), false);
    assert.equal(canEditBoardPlanning('member'), false);
  });

  it('validates hasPermission helper against DEFAULT_RBAC_MATRIX', () => {
    // Admin has all permissions
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'admin', 'rbac_security', 'canEdit'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'admin', 'work_tickets', 'canDelete'), true);

    // Executive can view & export, but cannot edit or view rbac_security
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'executive', 'dashboard', 'canView'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'executive', 'work_tickets', 'canExport'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'executive', 'work_tickets', 'canEdit'), false);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'executive', 'rbac_security', 'canView'), false);

    // Manager can create, edit, approve, sync, export tickets & teams
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'manager', 'work_tickets', 'canApprove'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'manager', 'work_tickets', 'canSync'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'manager', 'rbac_security', 'canView'), false);

    // Member cannot approve or manage org
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'member', 'work_tickets', 'canView'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'member', 'work_tickets', 'canCreate'), true);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'member', 'work_tickets', 'canApprove'), false);
    assert.equal(hasPermission(DEFAULT_RBAC_MATRIX, 'member', 'org_people', 'canView'), false);
  });
});
