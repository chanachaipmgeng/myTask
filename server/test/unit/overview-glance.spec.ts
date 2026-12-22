import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';
import { Ticket } from '../../../shared/domain/models';
import {
  buildOverviewGlance,
  stanceRowTickets,
  stanceSegments,
  ticketTaskSlice,
  ticketWorkStance,
} from '../../../shared/domain/overview-glance';

const today = '2026-11-28';

describe('overview glance', () => {
  it('an empty workspace gives zeros, not NaN', () => {
    const empty = buildOverviewGlance({ tickets: [], people: [], leaves: [], today, range: '7d' });
    assert.equal(empty.rows.find((row) => row.id === 'tickets')?.counts.total, 0);
    assert.equal(empty.rows.some((row) => row.id === 'reviews'), false);
    assert.equal(empty.taskStatus.donePct, 0);
    assert.equal(empty.taskStatus.slices.reduce((sum, slice) => sum + slice.count, 0), 0);
    assert.equal(empty.pulse.bars.length, 7);
    assert.equal(empty.pulse.bookedPct, 0);
    assert.equal(Number.isFinite(empty.pulse.effortMd), true);
    assert.equal(empty.pulse.bars.some((bar) => Number.isNaN(bar.capacityMd)), false);
  });

  const glance = buildOverviewGlance({
    tickets: SEED_TICKETS,
    people: SEED_PEOPLE,
    today,
    range: '7d',
    canOpenHandoff: true,
  });

  const tickets = glance.rows.find((row) => row.id === 'tickets')!;
  const projects = glance.rows.find((row) => row.id === 'projects')!;
  const sla = glance.rows.find((row) => row.id === 'sla')!;

  it('counts every ticket once across done, moving and waiting', () => {
    assert.ok(tickets && projects && sla);
    assert.equal(tickets.counts.done + tickets.counts.moving + tickets.counts.waiting, SEED_TICKETS.length);
    assert.equal(tickets.counts.total, SEED_TICKETS.length);
    assert.equal(glance.taskStatus.total, SEED_TICKETS.length);
    assert.equal(glance.taskStatus.done, tickets.counts.done);
    const progress = glance.taskStatus.slices.find((slice) => slice.id === 'progress')?.count ?? 0;
    const review = glance.taskStatus.slices.find((slice) => slice.id === 'review')?.count ?? 0;
    const waiting = glance.taskStatus.slices.find((slice) => slice.id === 'waiting')?.count ?? 0;
    assert.equal(progress + review, tickets.counts.moving);
    assert.equal(waiting, tickets.counts.waiting);
    assert.equal(
      glance.taskStatus.slices.reduce((sum, slice) => sum + slice.count, 0),
      SEED_TICKETS.length,
    );
    assert.equal(projects.counts.total > 0, true);
    assert.equal(projects.counts.done + projects.counts.moving + projects.counts.waiting, projects.counts.total);
    // The SLA row is about open work: closed tickets are the on-time KPI's business.
    assert.equal(sla.counts.total, SEED_TICKETS.filter((t) => !t.closed && t.workflowStatus !== 'Done').length);
    assert.equal(sla.route, '/work/handoff');
    assert.equal(glance.rows.some((row) => row.id === 'reviews'), false, 'seed has no open review queue');
  });

  it('splits the tickets row into segments that add up to 100%', () => {
    const segments = stanceSegments(tickets.counts);
    const pct = segments.reduce((sum, segment) => sum + segment.pct, 0);
    assert.ok(Math.abs(pct - 100) < 0.01);
    assert.equal(
      segments.reduce((sum, segment) => sum + segment.count, 0),
      tickets.counts.total,
    );
  });

  it('puts every ticket in the slice of its stance', () => {
    let stanceSum = 0;
    for (const ticket of SEED_TICKETS) {
      const stance = ticketWorkStance(ticket);
      const slice = ticketTaskSlice(ticket);
      stanceSum += 1;
      if (stance === 'done') assert.equal(slice, 'done');
      if (stance === 'waiting') assert.equal(slice, 'waiting');
      if (stance === 'moving') assert.ok(slice === 'progress' || slice === 'review');
    }
    assert.equal(stanceSum, SEED_TICKETS.length);
  });

  it('draws one bar per period and only the current one is partial', () => {
    const week = buildOverviewGlance({ tickets: SEED_TICKETS, people: SEED_PEOPLE, today, range: '8w' });
    const months = buildOverviewGlance({ tickets: SEED_TICKETS, people: SEED_PEOPLE, today, range: '6m' });
    assert.equal(week.pulse.bars.length, 8);
    assert.equal(months.pulse.bars.length, 6);
    assert.equal(week.pulse.bars.filter((bar) => bar.partial).length, 1);
    assert.equal(months.pulse.bars.filter((bar) => bar.partial).length, 1);
    assert.equal(glance.pulse.bars.filter((bar) => bar.partial).length, 1);
    assert.equal(glance.pulse.capacityMd > 0, true);
    for (const pulse of [glance.pulse, week.pulse, months.pulse]) {
      assert.equal(Number.isFinite(pulse.effortMd), true);
      assert.equal(Number.isFinite(pulse.capacityMd), true);
      assert.equal(Number.isFinite(pulse.bookedPct), true);
      const effort = Math.round(pulse.bars.reduce((sum, bar) => sum + bar.effortMd, 0) * 100) / 100;
      assert.equal(effort, pulse.effortMd);
    }
  });

  it('sends members to their list instead of the handoff page', () => {
    const member = buildOverviewGlance({
      tickets: SEED_TICKETS,
      people: SEED_PEOPLE,
      today,
      canOpenHandoff: false,
    });
    assert.equal(member.rows.find((row) => row.id === 'sla')?.route, '/work/list');
  });

  it('shows the review row only when something is in review', () => {
    const reviewTicket: Ticket = {
      ...SEED_TICKETS[0]!,
      id: 'REV-1',
      closed: false,
      closedOn: null,
      blocker: false,
      workflowStatus: 'In QA',
      assigneeId: 'itsara',
    };
    const readyTicket: Ticket = {
      ...reviewTicket,
      id: 'REV-2',
      workflowStatus: 'Ready for QA',
    };
    const withReview = buildOverviewGlance({
      tickets: [reviewTicket, readyTicket],
      people: SEED_PEOPLE.slice(0, 1),
      today,
    });
    const reviews = withReview.rows.find((row) => row.id === 'reviews');
    assert.ok(reviews);
    assert.equal(reviews.counts.moving, 1);
    assert.equal(reviews.counts.waiting, 1);
    assert.equal(reviews.counts.done, 0);
    assert.equal(reviews.counts.total, 2);
  });

  it('does not count a ticket closed late as open SLA work', () => {
    const late: Ticket = {
      ...SEED_TICKETS[0]!,
      id: 'LATE-1',
      closed: true,
      weekOffset: 2,
      policyDate: null,
      alertDate: null,
    };
    const lateGlance = buildOverviewGlance({ tickets: [late], people: [], today });
    assert.equal(lateGlance.rows.find((row) => row.id === 'sla')?.counts.total, 0, 'closed late is not open work');
    assert.equal(lateGlance.rows.find((row) => row.id === 'tickets')?.counts.done, 1);
  });

  it('splits open work into on time, stale and late', () => {
    const shiftDay = (days: number) => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const open = (id: string, extra: Partial<Ticket>): Ticket => ({
      ...SEED_TICKETS[0]!,
      id,
      closed: false,
      workflowStatus: 'In Progress',
      policyDate: null,
      alertDate: null,
      replyDate: null,
      ...extra,
    });
    const slaGlance = buildOverviewGlance({
      tickets: [
        open('LATE', { dueOn: shiftDay(-3), firstDueOn: shiftDay(-3) }),
        open('STALE', { dueOn: shiftDay(-200), firstDueOn: shiftDay(-200) }),
        open('HOLD', { dueOn: shiftDay(-3), firstDueOn: shiftDay(-3), opStatus: 'On Hold' }),
        open('FUTURE', { dueOn: shiftDay(5), firstDueOn: shiftDay(5) }),
      ],
      people: [],
      today,
    });
    const slaRow = slaGlance.rows.find((row) => row.id === 'sla')!;
    assert.deepEqual(
      { done: slaRow.counts.done, moving: slaRow.counts.moving, waiting: slaRow.counts.waiting },
      { done: 2, moving: 1, waiting: 1 },
      'not late (incl. on hold) · stale · late',
    );
  });

  it('each figure opens exactly the tickets it counts', () => {
    // The figure / bar segment of each row opens exactly the tickets it counts.
    for (const row of glance.rows) {
      if (row.id === 'projects') {
        assert.equal(stanceRowTickets('projects', SEED_TICKETS, null, today).length, SEED_TICKETS.length);
        continue;
      }
      assert.equal(stanceRowTickets(row.id, SEED_TICKETS, null, today).length, row.counts.total, `${row.id} total`);
      for (const stance of ['done', 'moving', 'waiting'] as const) {
        assert.equal(stanceRowTickets(row.id, SEED_TICKETS, stance, today).length, row.counts[stance], `${row.id} ${stance}`);
      }
    }
  });
});
