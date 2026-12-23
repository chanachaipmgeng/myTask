import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deadlineText } from '../../../shared/domain/alerts';
import { buildCoachingInsights, buildDeliveryRisks, buildSyncHygiene } from '../../../shared/domain/analytics';
import { summarizeDataGaps } from '../../../shared/domain/data-gaps';
import type { Person, Ticket } from '../../../shared/domain/models';
import { computeThreeWayTimeAudit, runPreflightChecklist } from '../../../shared/domain/multi-team';
import { loggedTimeShare, ticketsToLogTimeOn } from '../../../shared/domain/time-log';
import { workSummaryStats } from '../../../shared/domain/work-views';

const TODAY = '2026-12-24';

function ticket(over: Partial<Ticket>): Ticket {
  return {
    id: 'OP-1',
    source: 'openproject',
    opType: 'DEV-Feature',
    track: 'RND',
    type: 'Feature',
    module: 'm',
    size: 'S',
    estimateMd: 0.5,
    actualMd: 0.5,
    weekOffset: 0,
    reviewRounds: 0,
    blocker: false,
    reopenCount: 0,
    varianceCode: 'NONE',
    closed: false,
    dodPassed: true,
    inTimeBox: false,
    childTicketsSized: false,
    unplanned: false,
    assigneeId: 'a',
    programmerId: 'a',
    closedOn: null,
    workingDaysLeft: null,
    note: '',
    workflowStatus: 'In Progress',
    firstDueOn: '2026-12-30',
    dueOn: '2026-12-30',
    storyPoints: 1,
    ...over,
  } as Ticket;
}

const done = (over: Partial<Ticket>) =>
  ticket({ closed: true, workflowStatus: 'Done', closedOn: '2026-12-10', readyForQaAt: '2026-12-09', ...over });

const people = [{ id: 'a', nickname: 'A', role: 'Dev', track: 'RND', level: 'Mid', active: true }] as unknown as Person[];

// No repository is linked until a ticket carries an MR link. Before that, "no MR" says nothing about a ticket.
describe('MR checks wait for MR data', () => {
  const withoutMr = [ticket({ id: 'OP-1' }), done({ id: 'OP-2' })];
  const withMr = [...withoutMr, done({ id: 'OP-3', mrLink: 'https://git/mr/3' })];

  it('sync hygiene', () => {
    const missing = (tickets: Ticket[]) =>
      buildSyncHygiene(people, tickets).issues.filter((i) => i.issueType === 'missing-mr-link').map((i) => i.ticketId);
    assert.deepEqual(missing(withoutMr), []);
    assert.equal(buildSyncHygiene(people, withoutMr).readinessScore, 100);
    assert.deepEqual(missing(withMr), ['OP-2']);
  });

  it('data gaps', () => {
    assert.equal(summarizeDataGaps(withoutMr).byCode['no-mr'], 0);
    assert.equal(summarizeDataGaps(withMr).byCode['no-mr'], 1);
  });

  it('time audit', () => {
    const before = computeThreeWayTimeAudit(withoutMr, people);
    assert.equal(before.hasGitData, false);
    assert.equal(before.ghostProgressCount, 0);
    assert.equal(before.rows.find((r) => r.ticketId === 'OP-1')?.isAnomaly, false);
    const after = computeThreeWayTimeAudit(withMr, people);
    assert.equal(after.hasGitData, true);
    assert.equal(after.ghostProgressCount, 1);
  });
});

describe('work summary cards', () => {
  const cards = (tickets: Ticket[]) => workSummaryStats(tickets, people, { today: TODAY }).cards;
  const value = (tickets: Ticket[], id: string) => cards(tickets).find((card) => card.id === id)?.value;

  it('counts the open tickets nobody is named to do', () => {
    const tickets = [
      ticket({ id: 'OP-1', programmerId: undefined }),
      ticket({ id: 'OP-2', assigneeId: '', programmerId: undefined }),
      ticket({ id: 'OP-3' }),
      ticket({ id: 'OP-4', opType: 'SUP-Request', programmerId: undefined }),
      done({ id: 'OP-5', programmerId: undefined }),
    ];
    assert.equal(value(tickets, 'needsOwner'), '2');
  });

  it('counts what is due within a week, today included', () => {
    const due = (id: string, dueOn: string | null) => ticket({ id, dueOn, firstDueOn: dueOn });
    const tickets = [due('OP-1', TODAY), due('OP-2', '2026-12-31'), due('OP-3', '2027-01-01'), due('OP-4', '2026-12-23'), due('OP-5', null)];
    assert.equal(value(tickets, 'dueSoon'), '2');
  });

  it('has four cards and none that myProject never fills', () => {
    assert.deepEqual(cards([ticket({})]).map((card) => card.id), ['dueSoon', 'overdue', 'needsOwner', 'openMd']);
  });
});

// Each page asks for its own part, so opening one no longer computes the others.
describe('analytics parts', () => {
  it('lists open tickets only as delivery risks, riskiest first', () => {
    const risks = buildDeliveryRisks(people, [
      ticket({ id: 'OP-1' }),
      ticket({ id: 'OP-2', workingDaysLeft: -3, actualMd: 2 }),
      done({ id: 'OP-3' }),
    ]);
    assert.deepEqual(risks.map((r) => r.ticketId), ['OP-2', 'OP-1']);
    assert.equal(risks[0]!.riskLevel, 'สูงมาก');
  });

  it('gives one coaching row per person', () => {
    assert.deepEqual(buildCoachingInsights(people, [done({})], { asOf: TODAY }).map((r) => r.personId), ['a']);
  });
});

describe('tickets a person can log hours on from the time page', () => {
  const ids = (tickets: Ticket[], date = TODAY) => ticketsToLogTimeOn(tickets, 'a', date).map((t) => t.id);
  const mine = { opId: 1, assigneeId: 'x', programmerId: '', currentAssigneeId: 'x' };

  it('lists the ones they do or hold, on myProject only', () => {
    assert.deepEqual(
      ids([
        ticket({ ...mine, id: 'PROGRAMMER', programmerId: 'a' }),
        ticket({ ...mine, id: 'HOLDER', currentAssigneeId: 'a' }),
        ticket({ ...mine, id: 'OTHER' }),
        ticket({ ...mine, id: 'LOCAL', programmerId: 'a', opId: undefined }),
      ]).sort(),
      ['HOLDER', 'PROGRAMMER'],
    );
  });

  it('keeps a closed ticket for two weeks after it closed', () => {
    const closed = (id: string, closedOn: string) =>
      ticket({ ...mine, id, programmerId: 'a', closed: true, workflowStatus: 'Done', closedOn });
    assert.deepEqual(ids([closed('RECENT', '2026-12-15'), closed('OLD', '2026-11-30')]), ['RECENT']);
  });

  it('puts work in progress first, then what is due first, then closed tickets', () => {
    const own = { ...mine, programmerId: 'a' };
    assert.deepEqual(
      ids([
        ticket({ ...own, id: 'CLOSED', closed: true, workflowStatus: 'Done', closedOn: '2026-12-23' }),
        ticket({ ...own, id: 'LATER', workflowStatus: 'Backlog', dueOn: '2027-01-20' }),
        ticket({ ...own, id: 'SOONER', workflowStatus: 'Backlog', dueOn: '2026-12-26' }),
        ticket({ ...own, id: 'DOING', workflowStatus: 'In Progress', dueOn: '2027-02-01' }),
      ]),
      ['DOING', 'SOONER', 'LATER', 'CLOSED'],
    );
  });
});

describe('the due-date alert in plain words', () => {
  it('says today or how late, never a negative number of days left', () => {
    assert.equal(deadlineText(0), 'ครบกำหนดส่งวันนี้');
    assert.equal(deadlineText(-3), 'เลยกำหนดส่ง 3 วันทำการ');
    assert.equal(deadlineText(0.5), 'เหลือ 0.5 วันทำการก่อนครบกำหนดส่ง');
  });
});

describe('how much of the work has hours logged', () => {
  it('is the share of tickets closed this year with hours on them', () => {
    const closed = (actualMd: number, closedOn = '2026-10-05') =>
      ticket({ closed: true, workflowStatus: 'Done', closedOn, actualMd });
    assert.equal(loggedTimeShare([closed(1), closed(0), closed(0), closed(0), ticket({ actualMd: 0 })], TODAY), 25);
    assert.equal(loggedTimeShare([closed(0), closed(1, '2025-10-05')], TODAY), 0);
  });

  it('is unknown when nothing closed', () => {
    assert.equal(loggedTimeShare([ticket({})], TODAY), null);
  });
});

describe('story points are checked only where the board uses them', () => {
  const issues = (tickets: Ticket[]) =>
    buildSyncHygiene([], tickets).issues.filter((issue) => issue.issueType === 'missing-story-points').map((i) => i.ticketId);

  it('is not a gap when no ticket has any', () => {
    assert.deepEqual(issues([ticket({ id: 'A', storyPoints: undefined }), ticket({ id: 'B', storyPoints: null })]), []);
  });

  it('is a gap once some ticket has them', () => {
    assert.deepEqual(issues([ticket({ id: 'A', storyPoints: undefined }), ticket({ id: 'B', storyPoints: 3 })]), ['A']);
  });
});

describe('the lock preview tells no closed work from a low score', () => {
  const person = (id: string) => ({ id, nickname: id, track: 'RND', level: 'Mid', active: true }) as unknown as Person;
  const report = runPreflightChecklist(
    [person('a'), person('b')],
    [ticket({ id: 'A', closed: true, closedOn: '2026-12-10', workflowStatus: 'Done' })],
    [],
    [],
    { period: { type: 'month', key: '2026-12' } },
  );
  const row = (id: string) => report.previewDiffs.find((diff) => diff.personId === id)!;

  it('counts the closed tickets behind each index', () => {
    assert.deepEqual([row('a').currentTickets, row('a').previousTickets], [1, 0]);
    assert.deepEqual([row('b').currentTickets, row('b').previousTickets], [0, 0]);
  });

  it('does not call a person without closed tickets below target', () => {
    assert.equal(row('b').statusLabel, 'ไม่มีใบปิดในงวด');
    assert.notEqual(row('a').statusLabel, 'ไม่มีใบปิดในงวด');
  });
});
