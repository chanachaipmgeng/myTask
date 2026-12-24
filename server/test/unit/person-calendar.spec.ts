import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EmployeeLeave, Ticket } from '../../../shared/domain/models';
import { buildPersonCalendar, dayOffBook, monthGrid, summarizeMonth } from '../../../shared/domain/person-calendar';
import { dailyTimeLogFrom, mustLogTime } from '../../../shared/domain/time-log';

const TODAY = '2026-12-16';
const HOLIDAYS = [{ date: '2026-12-10', name: 'วันรัฐธรรมนูญ' }];
const LEAVES: Pick<EmployeeLeave, 'userId' | 'leaveDate' | 'leaveType' | 'deductMd'>[] = [
  { userId: 'a', leaveDate: '2026-12-08', leaveType: 'SICK', deductMd: 1 },
  { userId: 'a', leaveDate: '2026-12-09', leaveType: 'VACATION', deductMd: 0.5 },
  // Off anyway: a company holiday and a Saturday.
  { userId: 'a', leaveDate: '2026-12-10', leaveType: 'VACATION', deductMd: 1 },
  { userId: 'a', leaveDate: '2026-12-12', leaveType: 'VACATION', deductMd: 1 },
  { userId: 'b', leaveDate: '2026-12-11', leaveType: 'SICK', deductMd: 1 },
];
const ticket = (id: string, patch: Partial<Ticket>) =>
  ({ id, title: `Title ${id}`, module: 'X', assigneeId: 'a', closed: false, workflowStatus: 'In Progress', ...patch }) as Ticket;

const logged = (date: string, hours: number, ticketIds: string[] = []) => ({ date, hours, ticketIds, hasGitlabActivity: false });

const build = (hours: ReturnType<typeof logged>[] | null, tickets: Ticket[] = [], mustLog = (_date: string) => true) =>
  new Map(
    buildPersonCalendar({
      personId: 'a', ...monthGrid('2026-12'), today: TODAY, hoursPerDay: 6, mustLog, hours, tickets, dayOff: dayOffBook(HOLIDAYS, LEAVES),
    }).map((day) => [day.date, day]),
  );

describe('the days shown for a month', () => {
  it('are whole weeks, Monday to Sunday', () => {
    assert.deepEqual(monthGrid('2026-12'), { from: '2026-11-30', to: '2027-01-03' });
    assert.deepEqual(monthGrid('2027-02'), { from: '2027-02-01', to: '2027-02-28' });
  });
});

describe('the calendar of one person', () => {
  it('shows company holidays and the person’s own leave, and what is still expected that day', () => {
    const days = build([]);
    assert.deepEqual([days.get('2026-12-10')!.holiday, days.get('2026-12-10')!.leave, days.get('2026-12-10')!.target], ['วันรัฐธรรมนูญ', null, 0]);
    assert.deepEqual([days.get('2026-12-08')!.leave, days.get('2026-12-08')!.target], [{ label: 'ลาป่วย', fraction: 1 }, 0]);
    assert.deepEqual([days.get('2026-12-09')!.leave, days.get('2026-12-09')!.target], [{ label: 'ลาพักร้อน', fraction: 0.5 }, 3]);
    assert.deepEqual([days.get('2026-12-12')!.leave, days.get('2026-12-12')!.target], [null, 0]);
    assert.equal(days.get('2026-12-11')!.leave, null, 'the leave of someone else');
  });

  it('says which days have their hours, are short, or have none', () => {
    const days = build([logged('2026-12-14', 6, ['OP-1']), logged('2026-12-15', 2), logged('2026-12-09', 3), logged('2026-12-12', 1)]);
    assert.equal(days.get('2026-12-14')!.status, 'full');
    assert.deepEqual(days.get('2026-12-14')!.ticketIds, ['OP-1']);
    assert.equal(days.get('2026-12-15')!.status, 'short');
    assert.equal(days.get('2026-12-09')!.status, 'full', 'half a day of leave needs half the hours');
    assert.equal(days.get('2026-12-12')!.status, 'full', 'hours on a day off are never short');
    assert.equal(days.get('2026-12-16')!.status, 'missing');
    for (const date of ['2026-12-08', '2026-12-10', '2026-12-13', '2026-12-17']) {
      assert.equal(days.get(date)!.status, 'none', `${date}: off, or still to come`);
    }
  });

  it('never says hours are missing when they are not known', () => {
    const days = [...build(null).values()];
    assert.ok(days.every((day) => day.hours === null && day.status === 'none'));
    assert.equal(summarizeMonth(days, '2026-12').hours, null);
  });

  it('expects no hours on a day the person need not log, and still shows what they logged', () => {
    const days = build([logged('2026-12-07', 2), logged('2026-12-15', 2)], [], (date) => date >= '2026-12-14');
    assert.deepEqual([days.get('2026-12-07')!.target, days.get('2026-12-07')!.hours, days.get('2026-12-07')!.status], [0, 2, 'full']);
    assert.equal(days.get('2026-12-11')!.status, 'none');
    assert.equal(days.get('2026-12-14')!.status, 'missing');
    assert.equal(days.get('2026-12-15')!.status, 'short');
    const month = summarizeMonth([...days.values()], '2026-12');
    assert.deepEqual([month.hours, month.expected, month.fullDays, month.shortDays], [4, 18, 0, 3]);
  });

  it('puts the tickets on the day they are due: late first, closed last', () => {
    const days = build([], [
      ticket('OP-3', { dueOn: '2026-12-15', closed: true }),
      ticket('OP-2', { dueOn: '2026-12-15' }),
      ticket('OP-4', { dueOn: undefined, firstDueOn: '2026-12-18' }),
      ticket('OP-5', { dueOn: '2026-12-15', assigneeId: 'b' }),
      ticket('OP-6', { dueOn: '2026-12-16' }),
    ]);
    assert.deepEqual(days.get('2026-12-15')!.due.map((t) => [t.id, t.state]), [['OP-2', 'late'], ['OP-3', 'done']]);
    assert.deepEqual(days.get('2026-12-18')!.due, [{ id: 'OP-4', title: 'Title OP-4', state: 'open' }]);
    assert.equal(days.get('2026-12-16')!.due[0]!.state, 'open', 'due today is not late yet');
  });

  it('sums up the month without the days of the months around it', () => {
    const days = [...build(
      [logged('2026-11-30', 6), logged('2026-12-14', 6), logged('2026-12-15', 2)],
      [ticket('OP-1', { dueOn: '2026-11-30' }), ticket('OP-2', { dueOn: '2026-12-15' }), ticket('OP-3', { dueOn: '2026-12-18' })],
    ).values()];
    assert.deepEqual(summarizeMonth(days, '2026-12'), {
      hours: 8,
      // 1–16 December: 12 weekdays, less the holiday, a day and a half of leave.
      expected: 57,
      fullDays: 1,
      shortDays: 9,
      leaveDays: 1.5,
      holidays: 1,
      due: 2,
      late: 1,
    });
  });
});

describe('who logs hours every day', () => {
  it('is the developers, from 1 January 2027', () => {
    for (const track of ['RD', 'RND'] as const) {
      assert.equal(mustLogTime(track, '2026-12-31'), false);
      assert.equal(mustLogTime(track, '2027-01-01'), true);
      assert.equal(dailyTimeLogFrom(track), '2027-01-01');
    }
    for (const track of ['Implement', 'IMP', 'QA', 'UXBA', 'SUP', 'INFRA', undefined] as const) {
      assert.equal(mustLogTime(track, '2027-06-01'), false, String(track));
      assert.equal(dailyTimeLogFrom(track), null);
    }
  });
});
