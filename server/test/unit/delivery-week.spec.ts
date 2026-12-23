import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Ticket } from '../../../shared/domain/models';
import { moveWorkflow } from '../../../shared/domain/workflow';
import { DEFAULT_OPENPROJECT_MAPPING, mapWorkPackage } from '../../src/integrations/openproject/openproject.mapper';

/** The board and the myProject sync must give the same delivery the same on-time points. */
describe('weeks late: board and sync', () => {
  const ticket = (firstDueOn: string): Ticket =>
    ({
      id: 'T-1',
      track: 'RD',
      type: 'Feature',
      module: 'X',
      size: 'M',
      estimateMd: 1,
      actualMd: 1,
      weekOffset: 0,
      reopenCount: 0,
      varianceCode: 'NONE',
      closed: false,
      assigneeId: 'a',
      closedOn: null,
      workflowStatus: 'Code Review',
      storyPoints: 3,
      discipline: 'Full-stack',
      workCategory: 'Feature',
      firstDueOn,
      mrLink: 'https://git/mr/1',
    }) as unknown as Ticket;
  const deliverOn = (due: string, day: string): number => {
    const moved = moveWorkflow(ticket(due), 'Ready for QA', day);
    assert.ok(moved.ok && moved.ticket, JSON.stringify(moved));
    return moved.ticket.weekOffset;
  };

  /** The same delivery, read from myProject (customField44 = Reply Date). */
  const syncedOn = (due: string, day: string): number =>
    mapWorkPackage(
      { id: 1, subject: 'x', dueDate: due, updatedAt: `${day}T03:00:00Z`, customField44: day },
      { mapping: DEFAULT_OPENPROJECT_MAPPING, hoursPerMd: 6, personByOpUser: new Map(), spentHours: new Map(), today: day },
    ).weekOffset;

  it('counts a delivery later in the committed week as on time', () => {
    assert.equal(deliverOn('2026-12-22', '2026-12-25'), 0);
  });

  it('counts the next week as one week late, even one working day after a Friday', () => {
    assert.equal(deliverOn('2026-12-18', '2026-12-21'), 1);
  });

  it('counts two calendar weeks later as two, although fewer than eight days passed the first', () => {
    assert.equal(deliverOn('2026-12-22', '2027-01-04'), 2);
    assert.equal(deliverOn('2026-12-22', '2026-12-29'), 1);
  });

  it('agrees with the sync for every day around a due date', () => {
    for (let due = 14; due <= 20; due += 1) {
      for (let day = 10; day <= 31; day += 1) {
        const [dueOn, deliveredOn] = [`2026-12-${due}`, `2026-12-${day}`];
        assert.equal(deliverOn(dueOn, deliveredOn), syncedOn(dueOn, deliveredOn), `${dueOn} → ${deliveredOn}`);
      }
    }
  });
});
