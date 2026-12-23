import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAnalyticsReport } from '../../../shared/domain/analytics';
import type { Ticket, TicketStageLog } from '../../../shared/domain/models';
import { finishedMonthTrend } from '../../../shared/domain/month-trend';
import {
  UNKNOWN_REOPEN_CAUSE,
  computeHandoffSlaSummary,
  computeQualityAuditSummary,
  reopenCausePareto,
  stageAgingTickets,
} from '../../../shared/domain/multi-team';
import { personDashboard } from '../../../shared/domain/person-dashboard';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';

const TODAY = '2026-12-23';
const base = SEED_TICKETS.find((item) => item.id === 'IMP-OPEN')!;
const people = [...SEED_PEOPLE];
const dev = people.find((p) => p.id === base.assigneeId)!;

function make(id: string, patch: Partial<Ticket>): Ticket {
  return {
    ...base,
    id,
    closed: false,
    blocker: false,
    varianceCode: 'NONE',
    reopenCount: 0,
    readyForQaAt: null,
    actualStartOn: null,
    ...patch,
  };
}

describe('Waiting time comes from dates, never from the estimate', () => {
  const qa = (id: string, readyForQaAt: string | null, estimateMd = 1) =>
    make(id, { workflowStatus: 'Ready for QA', readyForQaAt, estimateMd, actualMd: estimateMd });

  it('counts the days since a ticket was sent to QA, whatever its size', () => {
    const small = computeHandoffSlaSummary([qa('S', '2026-12-03', 0.25)], [], people, TODAY);
    const large = computeHandoffSlaSummary([qa('L', '2026-12-03', 40)], [], people, TODAY);
    assert.equal(small.stageAging[0]!.qaDays, 20);
    assert.equal(large.stageAging[0]!.qaDays, 20);
    assert.equal(small.tickets[0]!.waitDays, 20);
  });

  it('shows the median, so one ticket left for years does not move the bar', () => {
    const tickets = [qa('A', '2026-12-21'), qa('B', '2026-12-20'), qa('C', '2023-01-01')];
    const report = computeHandoffSlaSummary(tickets, [], people, TODAY);
    assert.equal(report.stageAging[0]!.qaDays, 3);
    assert.equal(report.kpis.qaWaitMedianDays, 3, 'the chart and the QA card agree');
  });

  it('counts work in progress from its start date and leaves the backlog out', () => {
    const tickets = [
      make('WIP', { workflowStatus: 'In Progress', actualStartOn: '2026-12-13' }),
      make('TODO', { workflowStatus: 'Backlog', actualStartOn: '2024-01-01' }),
    ];
    const report = computeHandoffSlaSummary(tickets, [], people, TODAY);
    assert.equal(report.stageAging.length, 1);
    assert.equal(report.stageAging[0]!.inProgressDays, 10);
  });

  it('says it does not know instead of inventing a wait', () => {
    const tickets = [
      make('REVIEW', { workflowStatus: 'Code Review', actualStartOn: '2026-10-01' }),
      make('BACK', { workflowStatus: 'Reopened', actualStartOn: '2026-10-01', readyForQaAt: '2026-11-01' }),
      qa('NODATE', null),
    ];
    const report = computeHandoffSlaSummary(tickets, [], people, TODAY);
    const row = report.stageAging[0]!;
    assert.equal(row.reviewDays, null);
    assert.equal(row.inProgressDays, null);
    assert.equal(row.qaDays, null);
    assert.equal(row.undated, 3);
    const review = report.tickets.find((t) => t.ticketId === 'REVIEW')!;
    assert.equal(review.waitDays, null);
    assert.equal(review.isOverSla, false, 'no date, no SLA verdict');
    assert.equal(review.canPing, true, 'but the reviewer can still be reminded');
    assert.equal(report.kpis.waitingReviewOverdue, 0);
    assert.equal(report.kpis.stageWaitMedianDays, null);
  });

  it('prefers the open stage log, which knows the exact day', () => {
    const log: TicketStageLog = {
      id: 'l1',
      ticketId: 'REVIEW',
      fromStatus: 'In Progress',
      toStatus: 'Code Review',
      enteredAt: '2026-12-18T03:00:00Z',
      exitedAt: null,
    };
    const done: TicketStageLog = { ...log, id: 'l0', toStatus: 'In Progress', enteredAt: '2026-01-01T03:00:00Z', exitedAt: '2026-12-18T03:00:00Z', durationHours: 8000 };
    const report = computeHandoffSlaSummary([make('REVIEW', { workflowStatus: 'Code Review' })], [done, log], people, TODAY);
    assert.equal(report.stageAging[0]!.reviewDays, 5);
    assert.equal(report.stageAging[0]!.inProgressDays, null);
  });

  it('judges the SLA in working hours since the ticket arrived', () => {
    // 2026-12-23 is a Wednesday. Ready for QA allows 8 working hours = one working day.
    const report = computeHandoffSlaSummary([qa('Y', '2026-12-22'), qa('M', '2026-12-21')], [], people, TODAY);
    const over = Object.fromEntries(report.tickets.map((t) => [t.ticketId, t.isOverSla]));
    assert.deepEqual(over, { Y: false, M: true });
    assert.equal(report.kpis.waitingQaOverdue, 1);
    const weekend = computeHandoffSlaSummary([qa('FRI', '2026-12-18')], [], people, '2026-12-20');
    assert.equal(weekend.tickets[0]!.isOverSla, false, 'a weekend is not waiting time');
  });

  it('opens the same tickets the bar counted, undated ones last', () => {
    const tickets = [qa('NEW', '2026-12-20'), qa('OLD', '2026-10-01'), qa('NODATE', null)];
    const track = computeHandoffSlaSummary(tickets, [], people, TODAY).stageAging[0]!.track;
    const rows = stageAgingTickets(tickets, [], people, track, 'qa', TODAY);
    assert.deepEqual(rows.map((r) => [r.ticket.id, r.days]), [['OLD', 83], ['NEW', 3], ['NODATE', null]]);
  });
});

describe('Reopen causes are the ones people recorded', () => {
  const reopened = (id: string, reopenCount: number, patch: Partial<Ticket> = {}) =>
    make(id, { workflowStatus: 'Reopened', reopenCount, ...patch });

  it('does not guess a cause from the number of reopens or the reason a ticket was late', () => {
    const tickets = [reopened('R1', 1), reopened('R2', 3), reopened('R3', 1, { varianceCode: 'REQ' }), reopened('R4', 0, { isBugEscape: true })];
    const { reopenEscapes } = computeQualityAuditSummary(tickets, people);
    assert.deepEqual([...new Set(reopenEscapes.map((r) => r.bugCause))], [UNKNOWN_REOPEN_CAUSE]);
    const pareto = reopenCausePareto(reopenEscapes);
    assert.equal(pareto.points.length, 0);
    assert.equal(pareto.recordedTickets, 0);
    assert.equal(pareto.totalTickets, 4);
    assert.match(pareto.insight, /ยังไม่มีใบไหน/);
  });

  it('names only as many causes as it takes to reach 80%', () => {
    const rows = computeQualityAuditSummary(
      [
        reopened('A', 57, { bugCause: 'Logic' }),
        reopened('B', 40, { bugCause: 'UI' }),
        reopened('C', 3, { bugCause: 'API' }),
        reopened('D', 9),
      ],
      people,
    ).reopenEscapes;
    const pareto = reopenCausePareto(rows);
    assert.deepEqual(pareto.points.map((p) => [p.cause, p.count, p.cumPct]), [['Logic', 57, 57], ['UI', 40, 97], ['API', 3, 100]]);
    assert.equal(pareto.vitalFewCount, 2, '57% is not 80%, so one cause is not enough');
    assert.equal(pareto.total, 100);
    assert.equal(pareto.recordedTickets, 3);
    assert.match(pareto.insight, /97%/);
    assert.match(pareto.insight, /3 จาก 4 ใบ/);
  });
});

describe('Trend ignores the month that is still running', () => {
  const points = [
    { monthKey: '2026-09', value: 60 },
    { monthKey: '2026-10', value: 61 },
    { monthKey: '2026-11', value: 62 },
    { monthKey: '2026-12', value: 20 },
  ];

  it('fits finished months only and draws the line through the running one', () => {
    const trend = finishedMonthTrend(points, TODAY);
    assert.equal(Math.round(trend.slope! * 10) / 10, 1);
    assert.equal(trend.months, 3);
    assert.deepEqual(trend.line, [60, 61, 62, 63]);
    assert.ok(finishedMonthTrend(points, '2027-01-02').slope! < 0, 'December counts once it is over');
  });

  it('skips months without a value and needs two finished months', () => {
    const gap = finishedMonthTrend([points[0]!, { monthKey: '2026-10', value: null }, points[2]!, points[3]!], TODAY);
    assert.equal(gap.slope, 1);
    const short = finishedMonthTrend(points.slice(2), TODAY);
    assert.equal(short.slope, null);
    assert.deepEqual(short.line, [null, null]);
  });

  const closedIn = (month: string, n: number, weekOffset: number) =>
    Array.from({ length: n }, (_, i) =>
      make(`${month}-${i}`, { closed: true, workflowStatus: 'Done', closedOn: `${month}-10`, weekOffset, estimateMd: 1, actualMd: 1 }),
    );

  it('the coaching report and the person page follow the same rule', () => {
    const steady = [...closedIn('2026-10', 8, 0), ...closedIn('2026-11', 8, 0)];
    const running = closedIn('2026-12', 1, 2);
    const slope = (tickets: Ticket[]) =>
      buildAnalyticsReport([dev], tickets, undefined, { asOf: TODAY }).coachingInsights.find((c) => c.personId === dev.id)!.trendSlope;
    assert.equal(slope([...steady, ...running]), slope(steady));

    const trend = personDashboard(dev, [...steady, ...running], { asOf: TODAY }).trend;
    assert.deepEqual(trend.map((p) => p.monthKey), ['2026-10', '2026-11', '2026-12']);
  });
});
