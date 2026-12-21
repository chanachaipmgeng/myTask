import test from 'node:test';
import assert from 'node:assert/strict';
import type { Person, Ticket } from '../../../shared/domain/models';
import { filterTicketsByWorkspace, workspacePersonIds } from '../../../shared/domain/workspace-scope';
import { filterWorkTickets } from '../../../shared/domain/work-views';
import {
  parseAssigneeIdList,
  parseListQuery,
  resolveListedAssignees,
} from '../../src/common/list-query';

function person(id: string, teamId: string): Person {
  return {
    id,
    nickname: id,
    fullName: id,
    role: 'Dev',
    level: 'Mid',
    track: 'Implement',
    plannedMd: 5,
    teamId,
    active: true,
  };
}

function ticket(id: string, assigneeId: string): Ticket {
  return {
    id,
    track: 'Implement',
    type: 'Feature',
    module: 'Core',
    size: 'M',
    estimateMd: 1,
    actualMd: 1,
    weekOffset: 0,
    reviewRounds: 0,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed: false,
    dodPassed: false,
    inTimeBox: true,
    childTicketsSized: true,
    unplanned: false,
    assigneeId,
    closedOn: null,
    workingDaysLeft: null,
    note: '',
  };
}

test('parseAssigneeIdList splits, trims, and drops blanks', () => {
  assert.deepEqual(parseAssigneeIdList(' a, b ,a,, '), ['a', 'b']);
  assert.deepEqual(parseAssigneeIdList(undefined), []);
  assert.deepEqual(parseAssigneeIdList('   '), []);
});

test('parseListQuery keeps a single assigneeId and reads assigneeIds', () => {
  const single = parseListQuery({ assigneeId: 'itsara' });
  assert.equal(single.assigneeId, 'itsara');
  assert.deepEqual(single.assigneeIds, []);

  const many = parseListQuery({ assigneeIds: 'itsara,watchara' });
  assert.equal(many.assigneeId, undefined);
  assert.deepEqual(many.assigneeIds, ['itsara', 'watchara']);
});

test('resolveListedAssignees prefers an explicit set and falls back to the team', () => {
  assert.deepEqual(
    resolveListedAssignees({ assigneeIds: ['itsara', 'watchara'], teamAssignees: ['itsara', 'paweena'] }),
    { assigneeId: undefined, assigneeIds: ['itsara'], fromTeamScope: false },
  );
  assert.deepEqual(
    resolveListedAssignees({ assigneeIds: ['itsara', 'watchara'], teamAssignees: null }),
    { assigneeId: undefined, assigneeIds: ['itsara', 'watchara'], fromTeamScope: false },
  );
  assert.deepEqual(resolveListedAssignees({ assigneeId: 'itsara', teamAssignees: ['other'] }), {
    assigneeId: 'itsara',
    assigneeIds: null,
    fromTeamScope: false,
  });
  assert.deepEqual(resolveListedAssignees({ assigneeIds: [], teamAssignees: ['itsara', 'watchara'] }), {
    assigneeId: undefined,
    assigneeIds: ['itsara', 'watchara'],
    fromTeamScope: true,
  });
  assert.deepEqual(resolveListedAssignees({ assigneeIds: ['missing'], teamAssignees: ['itsara'] }), {
    assigneeId: undefined,
    assigneeIds: [],
    fromTeamScope: false,
  });
  assert.equal(resolveListedAssignees({ teamAssignees: null }).fromTeamScope, false);
});

test('empty person selection is everyone in scope, a set is only those assignees', () => {
  const people = [person('itsara', 'rd'), person('watchara', 'rd'), person('chanachai', 'imp')];
  const tickets = [ticket('A', 'itsara'), ticket('B', 'watchara'), ticket('C', 'chanachai'), ticket('D', '')];

  assert.deepEqual(workspacePersonIds({ personIds: [] }), []);
  assert.deepEqual(workspacePersonIds({ personId: 'itsara' }), ['itsara']);
  assert.deepEqual(workspacePersonIds({ personIds: [], personId: 'itsara' }), []);

  const everyone = filterTicketsByWorkspace(tickets, people, { personIds: [] }).map((row) => row.id);
  assert.deepEqual(everyone, ['A', 'B', 'C', 'D']);

  const pair = filterTicketsByWorkspace(tickets, people, { personIds: ['itsara', 'watchara'] }).map((row) => row.id);
  assert.deepEqual(pair, ['A', 'B']);

  const team = filterTicketsByWorkspace(tickets, people, { teamId: 'rd', personIds: ['itsara', 'chanachai'] }).map(
    (row) => row.id,
  );
  assert.deepEqual(team, ['A']);

  const byWorkView = filterWorkTickets(tickets, { assigneeIds: ['watchara', 'chanachai'] }).map((row) => row.id);
  assert.deepEqual(byWorkView, ['B', 'C']);
  assert.deepEqual(
    filterWorkTickets(tickets, { assigneeIds: [] }).map((row) => row.id),
    ['A', 'B', 'C', 'D'],
  );
  assert.deepEqual(
    filterWorkTickets(tickets, { assigneeId: 'itsara' }).map((row) => row.id),
    ['A'],
  );
});

test('work views keep only the teams the viewer can see when no team is picked', () => {
  const people = [person('a', 'rd'), person('b', 'qa'), person('c', 'imp')];
  const tickets = [ticket('t1', 'a'), ticket('t2', 'b'), ticket('t3', 'c')];
  const visible = filterWorkTickets(tickets, { people, teamIds: ['rd', 'qa'] }).map((t) => t.id);
  assert.deepEqual(visible, ['t1', 't2']);
  // An explicit team wins over the allowlist; an empty allowlist means no limit.
  assert.deepEqual(filterWorkTickets(tickets, { people, teamId: 'imp', teamIds: ['rd'] }).map((t) => t.id), ['t3']);
  assert.equal(filterWorkTickets(tickets, { people, teamIds: [] }).length, 3);
  // Same set as the workspace filter used by ภาพรวมงาน.
  const workspace = filterTicketsByWorkspace(tickets, people, { allowedTeams: ['rd', 'qa'] } as never).map((t) => t.id);
  assert.deepEqual(workspace, visible);
});
