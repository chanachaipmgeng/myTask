import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Ticket } from '../../../shared/domain/models';
import { ganttDateChanges, workGanttTasks } from '../../../shared/domain/work-views';
import { SEED_PEOPLE, SEED_TICKETS } from '../../../shared/seed';

const base = SEED_TICKETS.find((item) => item.id === 'IMP-OPEN')!;
const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null;

function task(patch: Partial<Ticket>) {
  return workGanttTasks([{ ...base, ...patch }], SEED_PEOPLE)[0]!;
}

describe('Timeline rows show the dates of the ticket', () => {
  it('leaves the length of the bar to the chart, which counts only its own way', () => {
    const row = task({ actualStartOn: '2026-12-21', dueOn: '2026-12-28', firstDueOn: '2026-12-28' });
    assert.equal(day(row.StartDate), '2026-12-21');
    assert.equal(day(row.EndDate), '2026-12-28');
    assert.ok(!('Duration' in row), 'a length in calendar days would move the due date');
  });

  it('keeps the start date empty when the ticket has none', () => {
    const row = task({ actualStartOn: null, dueOn: '2026-12-30', firstDueOn: '2026-12-10' });
    assert.equal(row.StartOn, null);
    assert.equal(row.DueOn, '2026-12-30');
    assert.equal(day(row.StartDate), '2026-12-30', 'one day at the due date, not a bar from the first due date');
  });

  it('ends the bar on the close date but still shows the due date', () => {
    const row = task({ closed: true, closedOn: '2026-05-11', actualStartOn: '2026-05-01', dueOn: '2026-05-08', firstDueOn: '2026-05-08' });
    assert.equal(day(row.EndDate), '2026-05-11');
    assert.equal(row.DueOn, '2026-05-08');
  });

  it('draws work that started after its due date on the due date and keeps the real start in the table', () => {
    const row = task({ actualStartOn: '2026-12-22', dueOn: '2026-12-15', firstDueOn: '2026-12-15' });
    assert.equal(day(row.StartDate), '2026-12-15');
    assert.equal(day(row.EndDate), '2026-12-15');
    assert.equal(row.StartOn, '2026-12-22');
  });
});

describe('Saving from the timeline sends only what the person changed', () => {
  const shown = { start: '2026-12-21', due: '2026-12-28', hasStart: true };

  it('sends the due date alone when only the due date moved', () => {
    assert.deepEqual(ganttDateChanges(shown, { start: '2026-12-21', due: '2026-12-30' }, 'TaskbarEditing'), {
      dueDate: '2026-12-30',
    });
  });

  it('sends the start date alone when it was typed in its cell, though the chart moves the end too', () => {
    assert.deepEqual(ganttDateChanges(shown, { start: '2026-12-23', due: '2026-12-30' }, 'CellEditing'), {
      startDate: '2026-12-23',
    });
  });

  it('sends both dates when the whole bar moved', () => {
    assert.deepEqual(ganttDateChanges(shown, { start: '2026-12-22', due: '2026-12-29' }, 'TaskbarEditing'), {
      startDate: '2026-12-22',
      dueDate: '2026-12-29',
    });
  });

  it('does not invent a start date when a bar without one moves', () => {
    const noStart = { start: '2026-12-28', due: '2026-12-28', hasStart: false };
    assert.deepEqual(ganttDateChanges(noStart, { start: '2026-12-30', due: '2026-12-30' }, 'TaskbarEditing'), {
      dueDate: '2026-12-30',
    });
  });

  it('sends nothing when no date changed', () => {
    assert.equal(ganttDateChanges(shown, { start: '2026-12-21', due: '2026-12-28' }, 'TaskbarEditing'), null);
    assert.equal(ganttDateChanges(shown, { start: undefined, due: undefined }, 'CellEditing'), null);
  });
});
