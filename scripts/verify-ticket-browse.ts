import assert from 'node:assert/strict';
import { SEED_PEOPLE, SEED_TICKETS } from '../shared/seed';
import { Ticket } from '../shared/domain/models';
import { ticketTaskSlice } from '../shared/domain/overview-glance';
import { resolvePersonTeamId } from '../shared/domain/work-views';
import { workflowStatusOf } from '../shared/domain/workflow';
import {
  TICKET_BROWSE_STATUS_OPTIONS,
  browseAssigneeIds,
  browseRemoteQuery,
  countTicketBrowseStatuses,
  filterTicketsForBrowse,
  isTicketDone,
  ticketBrowseBucket,
  ticketMatchesBrowseStatus,
  viewerTeamId,
} from '../shared/domain/ticket-browse';

const labels = TICKET_BROWSE_STATUS_OPTIONS.map((option) => option.label);
assert.deepEqual(labels, ['เปิด', 'งานรอจัด', 'กำลังทำ', 'ตรวจ', 'เสร็จ', 'ทั้งหมด']);

function ticket(partial: Partial<Ticket> & Pick<Ticket, 'id'>): Ticket {
  return {
    ...SEED_TICKETS[0],
    closed: false,
    blocker: false,
    reopenCount: 0,
    assigneeId: 'itsara',
    workflowStatus: 'Backlog',
    ...partial,
  };
}

const backlog = ticket({ id: 'B', workflowStatus: 'Backlog' });
const progress = ticket({ id: 'P', workflowStatus: 'In Progress', blocker: true });
const review = ticket({ id: 'R', workflowStatus: 'In QA' });
const ready = ticket({ id: 'Q', workflowStatus: 'Ready for QA' });
const codeReview = ticket({ id: 'C', workflowStatus: 'Code Review' });
const reopened = ticket({ id: 'O', workflowStatus: 'Reopened' });
const done = ticket({ id: 'D', workflowStatus: 'Done', closed: true });
const closedLate = ticket({ id: 'L', workflowStatus: 'In Progress', closed: true });
const rows = [backlog, progress, review, ready, codeReview, reopened, done, closedLate];

assert.equal(ticketBrowseBucket(backlog), 'upNext');
assert.equal(ticketBrowseBucket(reopened), 'upNext');
assert.equal(ticketBrowseBucket(progress), 'progress');
assert.equal(ticketTaskSlice(progress), 'waiting', 'glance นับใบติดบล็อกเป็นรอ แต่ชิปตรวจใบงานคงขั้นกำลังทำ');
assert.equal(ticketBrowseBucket(review), 'review');
assert.equal(ticketBrowseBucket(ready), 'review');
assert.equal(ticketBrowseBucket(codeReview), 'review');
assert.equal(ticketBrowseBucket(done), 'done');
assert.equal(ticketBrowseBucket(closedLate), 'done');
assert.equal(isTicketDone(done), true);
assert.equal(ticketMatchesBrowseStatus(backlog, 'open'), true);
assert.equal(ticketMatchesBrowseStatus(done, 'open'), false);
assert.equal(ticketMatchesBrowseStatus(progress, 'progress'), true);
assert.equal(ticketMatchesBrowseStatus(review, 'review'), true);

const counts = countTicketBrowseStatuses(rows);
assert.equal(counts.all, rows.length);
assert.equal(counts.upNext + counts.progress + counts.review + counts.done, rows.length);
assert.equal(counts.open + counts.done, rows.length);
assert.equal(counts.progress, 1);
assert.equal(counts.review, 3);
assert.equal(counts.done, 2);

const people = SEED_PEOPLE;
const itsaraTeam = viewerTeamId(people, 'itsara');
assert.equal(itsaraTeam, resolvePersonTeamId(people.find((person) => person.id === 'itsara')));
assert.notEqual(itsaraTeam, viewerTeamId(people, 'chanachai'));

const mine = filterTicketsForBrowse(SEED_TICKETS, people, {
  peopleScope: 'mine',
  personIds: [],
  status: 'all',
  selfId: 'itsara',
  teamId: itsaraTeam,
});
assert.ok(mine.length > 0);
assert.ok(mine.every((row) => row.assigneeId === 'itsara'));

const team = filterTicketsForBrowse(SEED_TICKETS, people, {
  peopleScope: 'team',
  personIds: [],
  status: 'all',
  selfId: 'itsara',
  teamId: itsaraTeam,
});
assert.ok(team.some((row) => row.assigneeId === 'itsara'));
assert.ok(team.every((row) => resolvePersonTeamId(people.find((person) => person.id === row.assigneeId)) === itsaraTeam));
assert.equal(team.some((row) => row.assigneeId === 'chanachai'), false);

const picked = ['itsara', 'kanchawee'];
const multi = filterTicketsForBrowse(SEED_TICKETS, people, {
  peopleScope: 'people',
  personIds: picked,
  status: 'all',
  selfId: 'itsara',
  teamId: itsaraTeam,
});
assert.ok(multi.length > 0);
assert.deepEqual(
  [...new Set(multi.map((row) => row.assigneeId))].sort(),
  [...picked].sort(),
);

const emptyPeople = filterTicketsForBrowse(SEED_TICKETS, people, {
  peopleScope: 'people',
  personIds: [],
  status: 'open',
  selfId: 'itsara',
  teamId: itsaraTeam,
});
assert.deepEqual(emptyPeople, []);
assert.equal(browseAssigneeIds(people, {
  peopleScope: 'people',
  personIds: ['', '  '],
  selfId: 'itsara',
  teamId: itsaraTeam,
}).size, 0);

const noSelf = filterTicketsForBrowse(SEED_TICKETS, people, {
  peopleScope: 'mine',
  personIds: [],
  status: 'all',
  selfId: '',
  teamId: '',
});
assert.deepEqual(noSelf, []);

const openOnly = filterTicketsForBrowse(rows, people, {
  peopleScope: 'mine',
  personIds: [],
  status: 'open',
  selfId: 'itsara',
  teamId: itsaraTeam,
});
assert.ok(openOnly.every((row) => workflowStatusOf(row) !== 'Done' && !row.closed));
assert.equal(openOnly.some((row) => row.id === 'D' || row.id === 'L'), false);

const remoteEmpty = browseRemoteQuery({
  peopleScope: 'people',
  personIds: [],
  status: 'open',
  selfId: 'itsara',
  teamId: itsaraTeam,
});
assert.equal(remoteEmpty.emptySelection, true);
assert.equal(remoteEmpty.clientNarrows, true);

console.log('verify-ticket-browse ok');
