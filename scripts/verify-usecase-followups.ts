import assert from 'node:assert/strict';
import { openLoad, ticketLoadMd } from '../shared/domain/capacity';
import { leaveReadinessCheck } from '../shared/domain/multi-team';
import { Ticket } from '../shared/domain/models';
import { addWorkingDays, personDaysOff } from '../shared/domain/work-views';
import { autoResumeOnDelivery, moveWorkflow } from '../shared/domain/workflow';

// Checks for the paused-ticket, leave-shift, capacity and leave-gate follow-ups.
const paused = {
  id: 'OP-1',
  assigneeId: 'chanachai',
  storyPoints: 3,
  mrLink: 'https://git.example/mr/1',
  reopenCount: 0,
  actualMd: 1,
  workflowStatus: 'In Progress',
  closed: false,
  closedOn: null,
  isPaused: true,
  pausedReason: 'Paused (By MD Mandate)',
  pausedAt: '2026-12-10T00:00:00Z',
  pausedDays: 2,
  pausedByTicketId: 'OP-9',
  firstDueOn: '2026-12-22',
  originalFirstDueOn: '2026-12-18',
  estimateMd: 1,
  size: 'M',
} as unknown as Ticket;

// Auto-resume: moving past In Progress lifts the pause but keeps the history.
assert.equal(autoResumeOnDelivery(paused, '2026-12-21').isPaused, true, 'still In Progress stays paused');
const delivered = autoResumeOnDelivery({ ...paused, workflowStatus: 'Ready for QA' } as Ticket, '2026-12-21');
assert.equal(delivered.isPaused, false);
assert.equal(delivered.pausedDays, 2);
assert.equal(delivered.pausedByTicketId, 'OP-9');
assert.equal(delivered.autoResumedOn, '2026-12-21');
const closed = autoResumeOnDelivery({ ...paused, workflowStatus: 'In Progress', closed: true } as Ticket, '2026-12-21');
assert.equal(closed.isPaused, false, 'closing always lifts the pause');
const unpaused = { ...paused, isPaused: false, workflowStatus: 'Done' } as Ticket;
assert.equal(autoResumeOnDelivery(unpaused, '2026-12-21'), unpaused, 'not paused: same object');
const moved = moveWorkflow({ ...paused, readyForQaAt: null, devDeliveredOn: null } as Ticket, 'Code Review', '2026-12-21');
assert.equal(moved.ok, true, moved.ok ? '' : moved.message);
if (moved.ok) assert.equal(moved.ticket.isPaused, false, 'board move to Code Review lifts the pause');

// Leave-aware shift: 2 working days from Fri 2026-12-18 with leave on 12-21 and 12-22 → Wed 12-23 + 1 = Thu 12-24.
const daysOff = personDaysOff([
  { leaveDate: '2026-12-21', deductMd: 1 },
  { leaveDate: '2026-12-22', deductMd: 1 },
  { leaveDate: '2026-12-23', deductMd: 0.5 },
]);
assert.equal(addWorkingDays('2026-12-18', 2), '2026-12-22', 'without leave');
assert.equal(addWorkingDays('2026-12-18', 2, daysOff), '2026-12-24', 'full-day leave skipped, half day counts');

// Capacity: no estimate → size, no size → 1 MD.
assert.equal(ticketLoadMd({ estimateMd: 1.5, size: 'XS', sizeSource: 'cf' }), 1.5);
assert.equal(ticketLoadMd({ estimateMd: 0, size: 'L', sizeSource: 'lead' }), 2);
assert.equal(ticketLoadMd({ estimateMd: 0, size: 'XS', sizeSource: 'none' }), 1, 'unconfirmed XS default is not a size');
assert.deepEqual(
  openLoad([
    { estimateMd: 1, size: 'M', sizeSource: 'cf' },
    { estimateMd: 0, size: 'S', sizeSource: 'cf' },
    { estimateMd: 0, size: 'XS', sizeSource: 'none' },
  ]),
  { md: 2.5, guessed: 2 },
);

// Gate 4.
const dec = { startOn: '2026-12-01', endOnExclusive: '2027-01-01' };
const ok = { lastSyncAt: '2026-12-21T01:00:00Z', sourceCount: 1, lastStatus: 'ok' as const, unmappedPeople: 0, holidaysInYear: 18 };
assert.equal(leaveReadinessCheck(5, 3, dec, ok, '2026-12-21').status, 'PASS', 'running period synced through yesterday');
assert.equal(leaveReadinessCheck(5, 3, dec, ok, '2027-01-05').status, 'WARN', 'closed period needs sync to its last day');
assert.equal(leaveReadinessCheck(5, 3, dec, { ...ok, unmappedPeople: 2 }, '2026-12-21').status, 'WARN');
assert.match(
  leaveReadinessCheck(5, 3, dec, { ...ok, unmappedPeople: 4, hrEmployeeCodes: 1 }, '2026-12-21').summary,
  /token ระดับองค์กร/,
  'few HR codes points at the token scope',
);
assert.equal(leaveReadinessCheck(5, 3, dec, { ...ok, holidaysInYear: 0 }, '2026-12-21').status, 'WARN');
assert.equal(leaveReadinessCheck(5, 3, dec, { ...ok, sourceCount: 0, lastSyncAt: null, lastStatus: null }, '2026-12-21').status, 'WARN');
assert.equal(leaveReadinessCheck(5, 3, dec, { ...ok, lastStatus: 'error' }, '2026-12-21').status, 'WARN');
assert.equal(leaveReadinessCheck(0, 0, dec, ok, '2026-12-21').status, 'FAIL');
assert.equal(leaveReadinessCheck(5, 0, dec, undefined, '2026-12-21').status, 'PASS', 'no sync info: legacy behaviour');

console.log('usecase follow-ups ok');
