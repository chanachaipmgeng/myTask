import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summarizeDataGaps, ticketDataGaps } from '../../../shared/domain/data-gaps';
import type { Ticket } from '../../../shared/domain/models';

function ticket(over: Partial<Ticket>): Ticket {
  return {
    id: 'OP-1',
    track: 'RD',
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
    closed: true,
    dodPassed: true,
    inTimeBox: false,
    childTicketsSized: false,
    unplanned: false,
    assigneeId: 'a',
    closedOn: '2026-11-20',
    workingDaysLeft: null,
    note: '',
    workflowStatus: 'Done',
    firstDueOn: '2026-11-01',
    receiptDate: '2026-10-20',
    readyForQaAt: '2026-10-30',
    mrLink: 'https://git/mr/1',
    sizeSource: 'estimate',
    ...over,
  } as Ticket;
}

const codes = (t: Ticket) => ticketDataGaps(t).map((g) => g.code);

describe('ticketDataGaps', () => {
  it('reports nothing for a complete closed ticket', () => {
    assert.deepEqual(codes(ticket({})), []);
  });

  it('flags a closed ticket with no estimate, no spent time and no size (full score by exemption)', () => {
    const c = codes(ticket({ estimateMd: 0, actualMd: 0, sizeSource: 'none' }));
    assert.ok(c.includes('no-estimate'));
    assert.ok(c.includes('no-actual'));
    assert.ok(c.includes('no-size'));
  });

  it('flags work without a Programmer once it has started, since the score then follows whoever holds the ticket', () => {
    const dev = { source: 'openproject' as const, opType: 'DEV-Bugs Fix', opStatus: 'Completed/Closed' };
    const closed = ticketDataGaps(ticket(dev)).find((g) => g.code === 'no-programmer');
    assert.equal(closed?.severity, 'high');
    assert.match(closed!.detail, /Assignee/);
    assert.ok(codes(ticket({ ...dev, closed: false, workflowStatus: 'In Progress' })).includes('no-programmer'));
    assert.ok(!codes(ticket({ ...dev, closed: false, workflowStatus: 'Backlog' })).includes('no-programmer'));
    assert.ok(!codes(ticket({ ...dev, programmerId: 'a' })).includes('no-programmer'));
    assert.ok(!codes(ticket({ ...dev, opStatus: 'Rejected/Cancelled' })).includes('no-programmer'));
    assert.ok(!codes(ticket({ ...dev, opType: 'CS-Service Request' })).includes('no-programmer'));
  });

  it('says so when a closed ticket without a Programmer has no holder either', () => {
    const gap = ticketDataGaps(ticket({ source: 'openproject', opType: 'DEV-Request', assigneeId: '' })).find((g) => g.code === 'no-programmer');
    assert.match(gap!.detail, /ไม่มีใครได้คะแนน/);
  });

  it('flags a first due date before the receipt date', () => {
    const gaps = ticketDataGaps(ticket({ closed: false, workflowStatus: 'In QA', firstDueOn: '2024-08-19', receiptDate: '2026-12-04' }));
    assert.equal(gaps[0]?.code, 'due-before-receipt');
    assert.equal(gaps[0]?.severity, 'high');
  });

  it('flags on-time measured from the reply date when Ready for QA is missing', () => {
    const gaps = ticketDataGaps(ticket({ readyForQaAt: null, devDeliveredOn: '2026-10-26' }));
    assert.equal(gaps.find((g) => g.code === 'no-qa-date')?.detail.includes('2026-10-26'), true);
  });

  it('does not ask for spent time or an MR on a ticket still in progress', () => {
    const c = codes(ticket({ closed: false, closedOn: null, workflowStatus: 'In Progress', actualMd: 0, mrLink: '' }));
    assert.ok(!c.includes('no-actual'));
    assert.ok(!c.includes('no-mr'));
  });

  it('flags a closed bug fix with no cause', () => {
    assert.ok(codes(ticket({ type: 'Bug-Fix' })).includes('bug-no-cause'));
    assert.ok(!codes(ticket({ type: 'Bug-Fix', problemCause: 'query ผิด' })).includes('bug-no-cause'));
  });

  it('summarizes counts', () => {
    const s = summarizeDataGaps([
      ticket({}),
      ticket({ id: 'OP-2', actualMd: 0 }),
      ticket({ id: 'OP-3', closed: false, closedOn: null, workflowStatus: 'In Progress' }),
      ticket({ id: 'OP-4', mrLink: '' }),
    ]);
    assert.equal(s.withGaps, 1, 'a missing MR link alone is not counted');
    assert.equal(s.byCode['no-mr'], 1);
    assert.equal(s.scoredWithGaps, 1);
    assert.equal(s.unscored, 1);
    assert.equal(s.byCode['no-actual'], 1);
  });
});
