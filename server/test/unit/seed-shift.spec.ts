import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isClosedWithinWindow } from '../../../shared/domain/closed-window';
import type { Ticket } from '../../../shared/domain/models';
import { DEFAULT_TRACK_WEIGHTS, scorePerson, scoreTicket } from '../../../shared/domain/scoring';
import {
  seedDateFrameWeeks,
  seedFrozenPeriods,
  seedWeekShift,
  shiftSeedDate,
  shiftTicketDates,
} from '../../../shared/domain/seed-shift';
import {
  SEED_ACTIVITY_REFERENCE_DATE,
  SEED_DISPUTES,
  SEED_LEAVES,
  SEED_PEOPLE,
  SEED_STAGE_LOGS,
  SEED_TICKET_REFERENCE_DATE,
  SEED_TICKETS,
  seedDisputesFor,
  seedLeavesFor,
  seedStageLogsFor,
  seedTicketsFor,
} from '../../../shared/seed';
import type { Queryable } from '../../src/db/db.service';
import { redateDemoSeed } from '../../src/db/seed';

/** One "today" per weekday, plus a year boundary and a leap day. */
const TODAYS = [
  '2026-12-21',
  '2026-12-22',
  '2026-12-23',
  '2026-12-24',
  '2026-12-25',
  '2026-12-26',
  '2026-12-27',
  '2027-01-01',
  '2028-02-29',
  '2031-07-15',
];

const DATE_FIELDS = ['closedOn', 'firstDueOn', 'dueOn', 'actualStartOn', 'devDeliveredOn'] as const;

function weekday(iso: string): number {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay();
}

function dayGap(from: string, to: string): number {
  return (Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000;
}

describe('seed date shift', () => {
  it('counts whole weeks from the reference date, rounding down', () => {
    assert.equal(seedWeekShift('2025-11-13', '2025-11-13'), 0);
    assert.equal(seedWeekShift('2025-11-19', '2025-11-13'), 0);
    assert.equal(seedWeekShift('2025-11-20', '2025-11-13'), 1);
    assert.equal(seedWeekShift('2026-12-22', '2025-11-13'), 57);
    assert.equal(seedWeekShift('2025-11-12', '2025-11-13'), -1);
  });

  it('shifts dates and timestamps by whole weeks and leaves blanks alone', () => {
    assert.equal(shiftSeedDate('2025-10-31', 57), '2026-12-04');
    assert.equal(shiftSeedDate('2024-02-26', 1), '2024-03-04');
    assert.equal(shiftSeedDate('2026-11-14T15:30:00Z', 5), '2026-12-19T15:30:00Z');
    assert.equal(shiftSeedDate('2026-11-14T15:30:00.250Z', 1), '2026-11-21T15:30:00.250Z');
    assert.equal(shiftSeedDate('2025-10-31', 0), '2025-10-31');
    assert.equal(shiftSeedDate(null, 3), null);
    assert.equal(shiftSeedDate(undefined, 3), undefined);
    assert.equal(shiftSeedDate('', 3), '');
    assert.equal(shiftSeedDate('not a date', 3), 'not a date');
  });

  it('shifts allocation dates with the ticket and does not touch the source ticket', () => {
    const base = SEED_TICKETS[0]!;
    const ticket: Ticket = {
      ...base,
      allocations: [
        {
          id: 'a1',
          ticketId: base.id,
          userId: 'paweena',
          roleTrack: 'IMP',
          estimatedMd: 1,
          actualMd: 1,
          allocatedDueOn: '2025-10-30',
          completedAt: '2025-10-29T09:00:00Z',
        },
      ],
    };
    const moved = shiftTicketDates(ticket, 2);
    assert.equal(moved.allocations?.[0]?.allocatedDueOn, '2025-11-13');
    assert.equal(moved.allocations?.[0]?.completedAt, '2025-11-12T09:00:00Z');
    assert.equal(ticket.allocations?.[0]?.allocatedDueOn, '2025-10-30');
    assert.equal(base.closedOn, SEED_TICKETS[0]!.closedOn);
  });
});

describe('seed relative to today', () => {
  it('is the authored seed at the reference date (verify and unit tests stay on fixed dates)', () => {
    assert.deepEqual(seedTicketsFor(SEED_TICKET_REFERENCE_DATE), SEED_TICKETS);
    assert.deepEqual(seedLeavesFor(SEED_ACTIVITY_REFERENCE_DATE), [...SEED_LEAVES]);
    assert.deepEqual(
      seedStageLogsFor(SEED_ACTIVITY_REFERENCE_DATE).map((log) => [log.enteredAt, log.exitedAt]),
      SEED_STAGE_LOGS.map((log) => [log.enteredAt, log.exitedAt]),
    );
    assert.deepEqual(
      seedDisputesFor(SEED_ACTIVITY_REFERENCE_DATE).map((dispute) => dispute.createdAt),
      SEED_DISPUTES.map((dispute) => dispute.createdAt),
    );
  });

  it('puts every closed seed ticket inside the 180-day window, never in the future', () => {
    for (const today of TODAYS) {
      const closed = seedTicketsFor(today).filter((ticket) => ticket.closed);
      assert.ok(closed.length > 0);
      for (const ticket of closed) {
        assert.ok(isClosedWithinWindow(ticket, today), `${ticket.id} closed ${ticket.closedOn} vs ${today}`);
        assert.ok((ticket.closedOn ?? '') <= today, `${ticket.id} closes after ${today}`);
      }
    }
  });

  it('keeps each case intact: same weekday, same gaps between dates, same ticket score', () => {
    for (const today of TODAYS) {
      const shifted = seedTicketsFor(today);
      assert.equal(shifted.length, SEED_TICKETS.length);
      shifted.forEach((ticket, index) => {
        const seed = SEED_TICKETS[index]!;
        assert.equal(ticket.id, seed.id);
        for (const field of DATE_FIELDS) {
          const before = seed[field];
          const after = ticket[field];
          assert.equal(Boolean(after), Boolean(before), `${seed.id}.${field}`);
          if (before && after) {
            assert.equal(weekday(after), weekday(before), `${seed.id}.${field} weekday`);
          }
        }
        if (seed.firstDueOn && seed.devDeliveredOn) {
          assert.equal(
            dayGap(ticket.firstDueOn!, ticket.devDeliveredOn!),
            dayGap(seed.firstDueOn, seed.devDeliveredOn),
            `${seed.id} delivery vs first due`,
          );
        }
        if (seed.actualStartOn && seed.closedOn) {
          assert.equal(
            dayGap(ticket.actualStartOn!, ticket.closedOn!),
            dayGap(seed.actualStartOn, seed.closedOn),
            `${seed.id} start to close`,
          );
        }
        assert.deepEqual(scoreTicket(ticket), scoreTicket(seed), `${seed.id} score`);
        const { closedOn: _c, firstDueOn: _f, dueOn: _d, actualStartOn: _a, devDeliveredOn: _v, ...rest } = ticket;
        const { closedOn: _c2, firstDueOn: _f2, dueOn: _d2, actualStartOn: _a2, devDeliveredOn: _v2, ...seedRest } = seed;
        assert.deepEqual(rest, seedRest, `${seed.id} non-date fields`);
      });
    }
  });

  it('keeps every person score, with seeded leave still falling after the last close', () => {
    const reference = SEED_PEOPLE.map((person) =>
      scorePerson(person, SEED_TICKETS, DEFAULT_TRACK_WEIGHTS, { leaves: SEED_LEAVES }),
    );
    for (const today of TODAYS) {
      const tickets = seedTicketsFor(today);
      const leaves = seedLeavesFor(today);
      const lastClose = tickets.reduce((max, t) => (t.closed && (t.closedOn ?? '') > max ? t.closedOn! : max), '');
      for (const leave of leaves) {
        assert.ok(leave.leaveDate > lastClose, `leave ${leave.leaveDate} vs last close ${lastClose}`);
        assert.ok(leave.leaveDate <= today);
      }
      const scores = SEED_PEOPLE.map((person) => scorePerson(person, tickets, DEFAULT_TRACK_WEIGHTS, { leaves }));
      assert.deepEqual(scores, reference, `person scores for ${today}`);
    }
  });

  it('dates disputes and stage logs within the week before today, after the tickets close', () => {
    for (const today of TODAYS) {
      const lastClose = seedTicketsFor(today).reduce(
        (max, t) => (t.closed && (t.closedOn ?? '') > max ? t.closedOn! : max),
        '',
      );
      for (const dispute of seedDisputesFor(today)) {
        assert.ok(dispute.createdAt.slice(0, 10) > lastClose);
        assert.ok(dispute.createdAt.slice(0, 10) <= today);
        if (dispute.resolvedAt) {
          assert.ok(dispute.resolvedAt >= dispute.createdAt);
        }
      }
      for (const log of seedStageLogsFor(today)) {
        assert.ok(log.enteredAt.slice(0, 10) <= today);
      }
    }
  });

  it('lists the KPI periods the seed covers from the shifted close dates', () => {
    assert.deepEqual(seedFrozenPeriods(SEED_TICKETS, SEED_TICKET_REFERENCE_DATE), [
      { periodType: 'month', periodKey: '2025-08' },
      { periodType: 'month', periodKey: '2025-09' },
      { periodType: 'month', periodKey: '2025-10' },
      { periodType: 'month', periodKey: '2025-11' },
      { periodType: 'quarter', periodKey: '2025-Q3' },
    ]);
    assert.deepEqual(seedFrozenPeriods(seedTicketsFor('2026-12-22'), '2026-12-22'), [
      { periodType: 'month', periodKey: '2026-10' },
      { periodType: 'month', periodKey: '2026-11' },
      { periodType: 'month', periodKey: '2026-12' },
      { periodType: 'quarter', periodKey: '2026-Q4' },
    ]);
  });
});

describe('seedDateFrameWeeks', () => {
  const seed = SEED_TICKETS.find((ticket) => ticket.closed && ticket.firstDueOn && ticket.actualStartOn)!;

  it('reads how many weeks a stored seed ticket is ahead of the file', () => {
    assert.equal(seedDateFrameWeeks(seed, seed), 0);
    assert.equal(seedDateFrameWeeks(shiftTicketDates(seed, 57), seed), 57);
  });

  it('rejects a ticket whose dates were edited', () => {
    const moved = shiftTicketDates(seed, 57);
    assert.equal(seedDateFrameWeeks({ ...moved, dueOn: '2026-12-09' }, seed), null);
    assert.equal(seedDateFrameWeeks({ ...moved, firstDueOn: shiftSeedDate(moved.firstDueOn, 1) }, seed), null);
    assert.equal(seedDateFrameWeeks({ ...moved, actualStartOn: null }, seed), null);
    assert.equal(seedDateFrameWeeks({ ...moved, pausedAt: '2026-12-01' }, seed), null);
  });

  it('rejects a ticket that was closed or reopened since seeding, and one without dates', () => {
    assert.equal(seedDateFrameWeeks({ ...seed, closed: false }, seed), null);
    const undated: Ticket = {
      ...seed,
      closed: false,
      closedOn: null,
      firstDueOn: null,
      dueOn: null,
      actualStartOn: null,
      devDeliveredOn: null,
    };
    assert.equal(seedDateFrameWeeks(undated, undated), null);
  });
});

/** Minimal work_items store that answers only the statements redateDemoSeed issues for tickets. */
function fakeDb(rows: Map<string, Ticket>, dueShifted: string[] = []): Queryable & { writes: string[] } {
  const writes: string[] = [];
  const toRow = (ticket: Ticket) => ({
    id: ticket.id,
    source: ticket.source ?? 'local',
    op_id: ticket.opId ?? null,
    assignee_id: ticket.assigneeId,
    closed: ticket.closed,
    closed_on: ticket.closedOn,
    data: ticket,
    synced_at: null,
    updated_at: new Date(),
  });
  return {
    writes,
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      if (sql.includes('FROM ticket_due_shifts')) {
        return dueShifted.map((ticket_id) => ({ ticket_id })) as T[];
      }
      if (sql.startsWith('SELECT * FROM work_items WHERE id')) {
        const ticket = rows.get(String(params[0]));
        return (ticket ? [toRow(ticket)] : []) as T[];
      }
      if (sql.includes('INSERT INTO work_items')) {
        const ticket = JSON.parse(String(params[6])) as Ticket;
        rows.set(ticket.id, ticket);
        writes.push(ticket.id);
        return [toRow(ticket)] as T[];
      }
      return [];
    },
  };
}

describe('redateDemoSeed', () => {
  const today = '2026-12-22';
  const asStored = (weeks: number): Map<string, Ticket> =>
    new Map(SEED_TICKETS.map((ticket) => [ticket.id, { ...shiftTicketDates(ticket, weeks), source: 'local' }]));

  it('moves untouched seed tickets to this week and is a no-op the second time', async () => {
    const rows = asStored(0);
    const db = fakeDb(rows);
    const dated = SEED_TICKETS.filter((ticket) => seedDateFrameWeeks(ticket, ticket) !== null).length;

    const first = await redateDemoSeed(db, () => undefined, today);
    assert.equal(first.tickets.moved, dated);
    assert.deepEqual(first.tickets.skipped, []);
    const expected = new Map(seedTicketsFor(today).map((ticket) => [ticket.id, ticket]));
    for (const [id, ticket] of rows) {
      assert.equal(ticket.closedOn, expected.get(id)!.closedOn, id);
      assert.equal(ticket.firstDueOn, expected.get(id)!.firstDueOn, id);
      assert.equal(ticket.devDeliveredOn, expected.get(id)!.devDeliveredOn, id);
    }

    db.writes.length = 0;
    const second = await redateDemoSeed(db, () => undefined, today);
    assert.equal(second.tickets.moved, 0);
    assert.equal(second.tickets.current, dated);
    assert.deepEqual(db.writes, []);
  });

  it('catches up a database seeded a few weeks ago and keeps edits made since', async () => {
    const rows = asStored(50);
    const edited = SEED_TICKETS.find((ticket) => ticket.closed && ticket.firstDueOn)!;
    rows.set(edited.id, { ...rows.get(edited.id)!, note: 'แก้โดยผู้ใช้', assigneeId: 'watchara' });
    const db = fakeDb(rows);

    await redateDemoSeed(db, () => undefined, today);
    const after = rows.get(edited.id)!;
    assert.equal(after.closedOn, shiftSeedDate(edited.closedOn, 57));
    assert.equal(after.note, 'แก้โดยผู้ใช้');
    assert.equal(after.assigneeId, 'watchara');
  });

  it('leaves edited, due-shifted, synced and re-closed tickets alone and names them', async () => {
    const rows = asStored(0);
    const dated = SEED_TICKETS.filter((ticket) => ticket.closed && ticket.firstDueOn);
    const [dueEdited, shifted, synced, reopened] = dated;
    rows.set(dueEdited!.id, { ...rows.get(dueEdited!.id)!, dueOn: '2025-12-25' });
    rows.set(synced!.id, { ...rows.get(synced!.id)!, source: 'openproject' });
    rows.set(reopened!.id, { ...rows.get(reopened!.id)!, closed: false });
    const before = structuredClone([dueEdited, shifted, synced, reopened].map((ticket) => rows.get(ticket!.id)));
    const db = fakeDb(rows, [shifted!.id]);

    const result = await redateDemoSeed(db, () => undefined, today);
    assert.deepEqual(
      [...result.tickets.skipped].sort(),
      [dueEdited!.id, shifted!.id, synced!.id, reopened!.id].sort(),
    );
    assert.deepEqual(
      [dueEdited, shifted, synced, reopened].map((ticket) => rows.get(ticket!.id)),
      before,
    );
    for (const id of result.tickets.skipped) {
      assert.ok(!db.writes.includes(id));
    }
  });
});
