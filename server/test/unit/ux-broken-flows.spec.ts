import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  connectionCredentialStatus,
  integrationHealth,
  integrationHealthLabel,
  integrationLastRunDay,
  integrationUsable,
  opCreateAvailability,
  opCreateBlockedReason,
} from '../../../shared/domain/integration-status';
import {
  closedCountLabel,
  closedRateLabel,
  closedWindowNote,
  closedWindowStart,
  isClosedWithinWindow,
  partialWindowMonth,
  splitDoneByWindow,
  withoutOlderClosed,
} from '../../../shared/domain/closed-window';
import type { Person, Ticket } from '../../../shared/domain/models';
import { disputeScoreDisplay, formatDisputeScore } from '../../../shared/domain/multi-team';
import {
  countTeamOpenTickets,
  countUnownedOpenForPeople,
  formatSidebarCount,
  formatSidebarRailCount,
  isUnassignedTicket,
  ticketAssigneeLabel,
  ticketAssigneeState,
  unownedOpenNote,
  unownedTicketTracksForTeams,
} from '../../../shared/domain/ticket-counts';
import { attentionOrder, filterWorkTickets, ganttTimelineWindow, nearestDueOrder } from '../../../shared/domain/work-views';
import { resolveTeamWorkspaceAccess } from '../../../shared/domain/workspace-scope';

describe('team workspace access (/org/teams/:teamId)', () => {
  const known = ['implement', 'rd'];

  it('opens a known team for a viewer without team limits', () => {
    assert.equal(resolveTeamWorkspaceAccess('rd', known, null), 'ok');
  });

  it('reports an unknown or empty id as not found, for any viewer', () => {
    assert.equal(resolveTeamWorkspaceAccess('nope', known, null), 'not-found');
    assert.equal(resolveTeamWorkspaceAccess('nope', known, ['implement']), 'not-found');
    assert.equal(resolveTeamWorkspaceAccess('  ', known, null), 'not-found');
  });

  it('keeps a lead out of a team that exists but is outside their scope', () => {
    assert.equal(resolveTeamWorkspaceAccess('rd', known, ['implement']), 'out-of-scope');
    assert.equal(resolveTeamWorkspaceAccess('implement', known, ['implement']), 'ok');
  });

  it('treats an allowed team without active members as existing', () => {
    assert.equal(resolveTeamWorkspaceAccess('staging', known, ['implement', 'staging']), 'ok');
  });
});

describe('Board card order over the cap (/work/board)', () => {
  it('does not put a ticket on hold since long ago above work that is due now', () => {
    const rows = [
      { id: 'held', dueOn: '2024-07-05', closed: false, workflowStatus: 'Backlog', opStatus: 'On Hold', isPaused: true },
      { id: 'late', dueOn: '2026-12-20', closed: false, workflowStatus: 'In Progress' },
      { id: 'none', dueOn: null, closed: false, workflowStatus: 'Backlog' },
    ] as unknown as Ticket[];
    assert.deepEqual(attentionOrder(rows, '2026-12-22').map((t) => t.id), ['late', 'none', 'held']);
  });
});

describe('Gantt row order over the cap (/work/timeline)', () => {
  const t = (id: string, dueOn: string | null, closed = false) =>
    ({ id, dueOn, firstDueOn: dueOn, closed, workflowStatus: closed ? 'Done' : 'In Progress' }) as unknown as Ticket;

  it('keeps the tickets due closest to today, before or after it, so the first rows have a bar in view', () => {
    const rows = [t('old', '2026-09-23'), t('none', null), t('closed', '2026-12-22', true), t('late', '2026-12-19'), t('next', '2026-12-24')];
    assert.deepEqual(nearestDueOrder(rows, '2026-12-22').map((x) => x.id), ['next', 'late', 'old', 'none', 'closed']);
  });

  it('puts the upcoming ticket first when both are equally far', () => {
    assert.deepEqual(nearestDueOrder([t('late', '2026-12-20'), t('next', '2026-12-24')], '2026-12-22').map((x) => x.id), ['next', 'late']);
  });
});

describe('Gantt timeline window (/work/timeline)', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00`);
  const bar = (start: string, end: string, baselineEnd?: string) => ({
    StartDate: day(start),
    EndDate: day(end),
    BaselineStartDate: baselineEnd ? day(start) : null,
    BaselineEndDate: baselineEnd ? day(baselineEnd) : null,
  });
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  it('starts at the oldest bar so overdue work stays on the chart', () => {
    const win = ganttTimelineWindow([bar('2026-10-20', '2026-11-05'), bar('2026-12-20', '2026-12-28')], '2026-12-22');
    assert.equal(iso(win.start), '2026-10-18');
    assert.equal(iso(win.end), '2027-01-07');
    assert.equal(iso(win.focus), '2026-12-17');
    assert.equal(win.hiddenBeforeStart, 0);
  });

  it('opens on the nearest bar when nothing is scheduled around today', () => {
    const past = ganttTimelineWindow([bar('2026-10-20', '2026-11-05')], '2026-12-22');
    assert.equal(iso(past.focus), '2026-10-22');
    const future = ganttTimelineWindow([bar('2027-02-10', '2027-02-20')], '2026-12-22');
    assert.equal(iso(future.focus), '2027-02-08');
  });

  it('ignores a baseline that reaches today when choosing where to open', () => {
    const win = ganttTimelineWindow([bar('2026-10-20', '2026-11-05', '2026-12-18')], '2026-12-22');
    assert.equal(iso(win.focus), '2026-10-22');
  });

  it('caps the window and counts rows that fall entirely before it', () => {
    const win = ganttTimelineWindow(
      [bar('2025-03-01', '2025-04-01'), bar('2025-11-01', '2026-12-30'), bar('2026-12-01', '2026-12-24')],
      '2026-12-22',
    );
    assert.equal(win.hiddenBeforeStart, 1);
    assert.equal(iso(win.start), '2025-12-20');
    assert.ok(win.focus.getTime() >= win.start.getTime() && win.focus.getTime() <= win.end.getTime());
  });

  it('still gives a window around today with no tasks', () => {
    const win = ganttTimelineWindow([], '2026-12-22');
    assert.equal(iso(win.start), '2026-12-15');
    assert.equal(iso(win.end), '2027-01-07');
    assert.equal(win.hiddenBeforeStart, 0);
  });
});

describe('integration status (one definition for every page)', () => {
  it('does not call a connection configured when its saved secret cannot be read', () => {
    const status = connectionCredentialStatus({
      url: 'https://op.example.com',
      envSecret: '',
      savedSecret: '',
      hasSavedSecret: true,
    });
    assert.deepEqual(status, { configured: false, hasSecret: false, secretUnreadable: true });
  });

  it('accepts an env secret or a readable saved secret, and needs a URL', () => {
    const base = { url: 'https://op.example.com', envSecret: '', savedSecret: '', hasSavedSecret: false };
    assert.equal(connectionCredentialStatus({ ...base, envSecret: 'tok' }).configured, true);
    assert.equal(connectionCredentialStatus({ ...base, savedSecret: 'tok', hasSavedSecret: true }).configured, true);
    assert.equal(connectionCredentialStatus({ ...base, url: '', envSecret: 'tok' }).configured, false);
    assert.equal(connectionCredentialStatus(base).secretUnreadable, false);
  });

  it('only reports "ok" after a successful last run', () => {
    assert.equal(integrationHealth({ configured: false, enabled: true }), 'not-configured');
    assert.equal(integrationHealth({ configured: true, enabled: false, lastRuns: [{ status: 'success' }] }), 'off');
    assert.equal(integrationHealth({ configured: true, enabled: true, lastRuns: [] }), 'untested');
    assert.equal(integrationHealth({ configured: true, enabled: true, lastRuns: [{ status: 'running' }] }), 'syncing');
    assert.equal(
      integrationHealth({ configured: true, enabled: true, lastRuns: [{ status: 'failed' }, { status: 'success' }] }),
      'failed',
    );
    assert.equal(integrationHealth({ configured: true, enabled: true, lastRuns: [{ status: 'success' }] }), 'ok');
  });

  it('labels each state in Thai and dates the last run in Bangkok time', () => {
    assert.equal(integrationHealthLabel('not-configured'), 'ยังไม่ได้ตั้งค่า');
    assert.equal(integrationHealthLabel('untested', { action: 'ส่ง' }), 'ตั้งค่าแล้ว · ยังไม่เคยส่ง');
    const runDay = integrationLastRunDay([{ status: 'success', finished_at: '2026-12-21T18:30:00Z' }]);
    assert.equal(runDay, '22/12/2026');
    assert.equal(integrationHealthLabel('ok', { lastRunDay: runDay }), 'เชื่อมต่อได้ · ซิงก์ล่าสุด 22/12/2026');
    assert.equal(integrationLastRunDay([]), '');
  });

  it('tells up front whether a ticket can be created on myProject', () => {
    assert.equal(opCreateAvailability(null), 'unknown');
    assert.equal(opCreateAvailability({ configured: false, enabled: true, writeback: true }), 'not-connected');
    assert.equal(opCreateAvailability({ configured: true, enabled: false, writeback: true }), 'not-connected');
    assert.equal(opCreateAvailability({ configured: true, enabled: true, writeback: false }), 'validate-only');
    assert.equal(opCreateAvailability({ configured: true, enabled: true, writeback: true }), 'ready');
    assert.equal(opCreateBlockedReason('ready', false), '');
    assert.equal(opCreateBlockedReason('unknown', true), '');
    assert.match(opCreateBlockedReason('not-connected', false), /แจ้งผู้ดูแลระบบ/);
    assert.match(opCreateBlockedReason('not-connected', true), /เชื่อมต่อ & ซิงก์/);
  });
});

describe('ticket counters shared by the work hub, sidebar and dashboards', () => {
  const person = (id: string, teamId: string, active = true) =>
    ({ id, nickname: id, fullName: id, teamId, track: teamId === 'rd' ? 'RD' : 'Implement', active }) as unknown as Person;
  const ticket = (id: string, assigneeId: string, track: string, closed = false, closedOn?: string) =>
    ({ id, assigneeId, track, closed, closedOn, workflowStatus: closed ? 'Done' : 'In Progress' }) as unknown as Ticket;
  const people = [person('a', 'rd'), person('b', 'rd'), person('c', 'implement')];
  const tickets = [
    ticket('T1', 'a', 'RD'),
    ticket('T2', 'b', 'RD'),
    ticket('T3', '', 'RD'),
    ticket('T4', 'ghost', 'RD'),
    ticket('T5', 'c', 'Implement'),
    ticket('T6', '', 'Implement'),
    ticket('T7', 'a', 'RD', true, '2026-12-01'),
  ];

  it('counts a team’s open tickets as assigned + not owned yet', () => {
    assert.deepEqual(countTeamOpenTickets(tickets, people, ['rd']), { total: 4, assigned: 2, unowned: 2 });
    assert.deepEqual(countTeamOpenTickets(tickets, people, ['implement']), { total: 2, assigned: 1, unowned: 1 });
    assert.deepEqual(countTeamOpenTickets(tickets, people, []), { total: 6, assigned: 3, unowned: 3 });
  });

  it('matches the work hub filter for the same team', () => {
    const hub = filterWorkTickets(tickets, { teamId: 'rd', people, statusScope: 'unclosed' });
    assert.equal(hub.length, countTeamOpenTickets(tickets, people, ['rd']).total);
  });

  it('reconciles a per-person count with the team count', () => {
    const rd = people.filter((p) => p.teamId === 'rd');
    assert.equal(countUnownedOpenForPeople(tickets, people, rd), 2);
    assert.equal(unownedOpenNote(2), '+2 ใบยังไม่มีผู้รับ');
    assert.equal(unownedOpenNote(0), '');
    // One person picked out of the team: the team's unowned tickets are not theirs.
    assert.equal(countUnownedOpenForPeople(tickets, people, [people[0]]), 0);
  });

  it('keeps "unassigned" for tickets with no assignee only', () => {
    const names = new Map([['a', 'เอ']]);
    assert.equal(isUnassignedTicket({ assigneeId: '' }), true);
    assert.equal(isUnassignedTicket({ assigneeId: 'ghost' }), false);
    assert.equal(ticketAssigneeState('ghost', names), 'unknown');
    assert.equal(ticketAssigneeLabel('', names), 'ยังไม่มีผู้รับ');
    assert.equal(ticketAssigneeLabel('a', names), 'เอ');
    assert.equal(ticketAssigneeLabel('ghost', names), 'ghost (ไม่อยู่ในรายชื่อ)');
  });

  it('maps a team to the tracks whose unowned tickets belong to it', () => {
    assert.deepEqual(unownedTicketTracksForTeams(['rd']), ['RD', 'RND']);
    assert.deepEqual(unownedTicketTracksForTeams(['implement']), ['Implement', 'IMP']);
    assert.deepEqual(unownedTicketTracksForTeams(['platform']), []);
  });

  it('shows the real sidebar count on the expanded menu, including thousands', () => {
    assert.equal(formatSidebarCount(7), '7');
    assert.equal(formatSidebarCount(35), '35');
    assert.equal(formatSidebarCount(99), '99');
    assert.equal(formatSidebarCount(100), '100');
    assert.equal(formatSidebarCount(1354), '1,354');
  });

  it('keeps 99+ only on the collapsed icon rail', () => {
    assert.equal(formatSidebarRailCount(7), '7');
    assert.equal(formatSidebarRailCount(99), '99');
    assert.equal(formatSidebarRailCount(100), '99+');
    assert.equal(formatSidebarRailCount(1354), '99+');
  });
});

describe('closed-ticket window labels', () => {
  const closed = (closedOn: string) => ({ closed: true, closedOn });

  it('counts tickets closed since 1 January and says "this year" only for those', () => {
    const today = '2026-12-22';
    assert.equal(closedWindowStart(today), '2026-01-01');
    assert.equal(closedWindowStart('2027-01-01'), '2027-01-01');
    assert.equal(isClosedWithinWindow(closed('2026-01-01'), today), true);
    assert.equal(isClosedWithinWindow(closed('2025-12-31'), today), false);
    assert.equal(isClosedWithinWindow({ closed: false, closedOn: '2026-12-01' }, today), false);
    const old = splitDoneByWindow([closed('2025-10-31'), closed('2025-08-29')], today);
    assert.equal(closedCountLabel(old), '2 ใบ (ปิดก่อนปีนี้ทั้งหมด)');
    assert.equal(closedWindowNote(old), 'ปิดก่อนปีนี้ทั้งหมด');
    const mixed = splitDoneByWindow([closed('2026-12-01'), closed('2025-08-29'), closed('')], today);
    assert.deepEqual(mixed, { total: 3, inWindow: 1, older: 2 });
    assert.equal(closedCountLabel(mixed), '3 ใบ (1 ใบในปีนี้)');
    assert.equal(closedCountLabel(splitDoneByWindow([closed('2026-12-01')], today)), '1 ใบ (ในปีนี้)');
  });

  it('keeps open work and drops tickets closed before this year', () => {
    const rows = [closed('2026-01-01'), closed('2025-12-31'), { closed: false, closedOn: null }];
    assert.deepEqual(withoutOlderClosed(rows, '2026-12-22'), [rows[0], rows[2]]);
  });

  it('calls a month partial only when the window starts inside it', () => {
    assert.equal(partialWindowMonth('2026-01-01'), '');
    assert.equal(partialWindowMonth('2026-06-25'), '2026-06');
    assert.equal(partialWindowMonth(''), '');
  });

  it('shows no rate, not 0%, when nothing was closed', () => {
    assert.equal(closedRateLabel(0, 0), '—');
    assert.equal(closedRateLabel(0, 4), '0%');
    assert.equal(closedRateLabel(93.33, 15, 1), '93.3%');
    assert.equal(closedRateLabel(100, 15, 1), '100%');
  });
});

describe('dispute score shown in the table and the detail pane', () => {
  const projection = {
    ticketScoreBefore: 90,
    ticketScoreAfter: 100,
    ticketScoreDiff: 10,
    personIndexBefore: 80,
    personIndexAfter: 81,
    personIndexDiff: 1,
  };

  it('uses the live projection for a pending request and the filed numbers otherwise', () => {
    const filed = { scoreBefore: 60, scoreProjected: 100 };
    assert.deepEqual(disputeScoreDisplay({ ...filed, status: 'PENDING' }, projection), { before: 90, after: 100, source: 'live' });
    assert.deepEqual(disputeScoreDisplay({ ...filed, status: 'PENDING' }, null), { before: 60, after: 100, source: 'filed' });
    assert.deepEqual(disputeScoreDisplay({ ...filed, status: 'APPROVED' }, projection), { before: 60, after: 100, source: 'filed' });
    assert.equal(formatDisputeScore(90), '90.0');
    assert.equal(formatDisputeScore(null), 'ยังไม่มีคะแนน');
  });
});

describe('controls that need an integration', () => {
  it('are usable only when the connection is set up and switched on', () => {
    assert.equal(integrationUsable({ configured: true, enabled: true }), true);
    assert.equal(integrationUsable({ configured: false, enabled: true }), false);
    assert.equal(integrationUsable({ configured: true, enabled: false }), false);
    assert.equal(integrationUsable(undefined), null);
  });
});
