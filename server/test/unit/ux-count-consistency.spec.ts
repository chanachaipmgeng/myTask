import test from 'node:test';
import assert from 'node:assert/strict';
import type { Person, Ticket, TicketDispute } from '../../../shared/domain/models';
import { runPreflightChecklist } from '../../../shared/domain/multi-team';
import {
  TICKET_BROWSE_STATUS_OPTIONS,
  countTicketBrowseStatuses,
  filterBacklogForBrowse,
} from '../../../shared/domain/ticket-browse';

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: 'T-1',
    track: 'Implement',
    type: 'Feature',
    module: 'Core',
    size: 'M',
    estimateMd: 1,
    actualMd: 1,
    weekOffset: 0,
    reviewRounds: 1,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed: false,
    dodPassed: false,
    inTimeBox: false,
    childTicketsSized: false,
    unplanned: false,
    assigneeId: 'u1',
    closedOn: null,
    workingDaysLeft: 2,
    note: '',
    ...overrides,
  };
}

function makePerson(overrides: Partial<Person> = {}): Person {
  return {
    id: 'u1',
    nickname: 'Dev1',
    fullName: 'Dev One',
    role: 'Developer',
    track: 'Implement',
    level: 'Mid',
    plannedMd: 10,
    ...overrides,
  };
}

function pendingDispute(): TicketDispute {
  return {
    id: 'd1',
    disputeCode: 'DSP-1',
    ticketId: 'T-1',
    requesterId: 'u1',
    requestedFlag: 'REQ',
    reason: 'scope changed',
    scoreBefore: 60,
    scoreProjected: 80,
    status: 'PENDING',
    createdAt: '2026-12-01T00:00:00Z',
  };
}

test('preflight: every gate PASS reads as ready', () => {
  const report = runPreflightChecklist([makePerson()], [makeTicket({ closed: true, closedOn: '2026-12-01', workflowStatus: 'Done' })]);
  assert.equal(report.passCount, 4);
  assert.equal(report.warnCount, 0);
  assert.equal(report.readiness, 'ready');
  assert.equal(report.isReadyToFreeze, true);
});

test('preflight: a WARN gate (closed tickets without Actual MD) is 75% but not "ready"', () => {
  const report = runPreflightChecklist(
    [makePerson()],
    [makeTicket({ closed: true, closedOn: '2026-12-01', workflowStatus: 'Done', actualMd: 0 })],
  );
  assert.equal(report.overallReadinessScore, 75);
  assert.equal(report.checks.find((c) => c.stage === 3)?.status, 'WARN');
  assert.equal(report.warnCount, 1);
  assert.equal(report.readiness, 'review');
  // WARN does not block freezing, it only asks the lead to look first.
  assert.equal(report.isReadyToFreeze, true);
});

test('preflight: a FAIL gate blocks even when three gates pass', () => {
  // No people → gate 4 FAILs; the other gates pass, so the share is still 75%.
  const report = runPreflightChecklist([], [makeTicket({ closed: true, closedOn: '2026-12-01', workflowStatus: 'Done' })]);
  assert.equal(report.overallReadinessScore, 75);
  assert.equal(report.failCount, 1);
  assert.equal(report.readiness, 'blocked');
  assert.equal(report.isReadyToFreeze, false);
});

test('preflight: a pending score-review request blocks freezing', () => {
  const report = runPreflightChecklist(
    [makePerson()],
    [makeTicket({ closed: true, closedOn: '2026-12-01', workflowStatus: 'Done' })],
    [pendingDispute()],
  );
  assert.equal(report.readiness, 'blocked');
  assert.equal(report.isReadyToFreeze, false);
});

test('browse chip "รอเริ่ม" = Backlog + Reopened; the backlog tab counts Backlog only', () => {
  const people = [makePerson({ id: 'u1' })];
  const tickets = [
    makeTicket({ id: 'B-1', workflowStatus: 'Backlog' }),
    makeTicket({ id: 'B-2', workflowStatus: 'Backlog', assigneeId: '' }),
    makeTicket({ id: 'R-1', workflowStatus: 'Reopened', reopenCount: 1 }),
    makeTicket({ id: 'P-1', workflowStatus: 'In Progress' }),
  ];
  const counts = countTicketBrowseStatuses(tickets);
  assert.equal(counts.upNext, 3);

  const backlog = filterBacklogForBrowse(tickets, people, {
    peopleScope: 'people',
    personIds: [],
    status: 'open',
    selfId: 'u1',
    teamId: '',
  });
  assert.deepEqual(
    backlog.map((t) => t.id),
    ['B-1', 'B-2'],
  );
  // The difference is the reopened card, so the chip must not reuse the backlog tab's name.
  const chip = TICKET_BROWSE_STATUS_OPTIONS.find((o) => o.id === 'upNext');
  assert.ok(chip);
  assert.notEqual(chip.label, 'งานรอจัด');
  assert.match(chip.hint, /Reopened/);
});
