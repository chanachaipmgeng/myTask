import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { planNewWork } from '../../../shared/domain/capacity';
import { normalizeLeaveType, weekDeductions } from '../../../shared/domain/leaves';
import type { EmployeeLeave, Person } from '../../../shared/domain/models';
import { shiftWorkingDays } from '../../../shared/domain/policy-sla';
import {
  isWorkingDay,
  publicHolidayName,
  setPublicHolidays,
  workingDaysInRange,
} from '../../../shared/domain/work-calendar';
import { addWorkingDays } from '../../../shared/domain/work-views';
import { workingDaysBetween } from '../../../shared/domain/workflow';

// Week of Mon 2026-12-07: Mon 7 = holiday (memorial day substitute), Thu 10 = Constitution Day.
const DEC_HOLIDAYS = [
  { date: '2026-12-07', name: 'ชดเชยวันคล้ายวันสวรรคต ร.9' },
  { date: '2026-12-10', name: 'วันรัฐธรรมนูญ' },
];

afterEach(() => setPublicHolidays([]));

describe('work calendar', () => {
  it('treats weekends and registered holidays as days off', () => {
    setPublicHolidays(DEC_HOLIDAYS);
    assert.equal(isWorkingDay('2026-12-07'), false);
    assert.equal(isWorkingDay('2026-12-08'), true);
    assert.equal(isWorkingDay('2026-12-12'), false);
    assert.equal(publicHolidayName('2026-12-10'), 'วันรัฐธรรมนูญ');
    assert.deepEqual(workingDaysInRange('2026-12-07', '2026-12-11'), ['2026-12-08', '2026-12-09', '2026-12-11']);
  });

  it('is weekends-only until a calendar is loaded', () => {
    assert.equal(isWorkingDay('2026-12-10'), true);
    assert.equal(workingDaysBetween('2026-12-04', '2026-12-11'), 5);
  });
});

describe('working-day math skips company holidays', () => {
  it('workingDaysBetween (workingDaysLeft)', () => {
    setPublicHolidays(DEC_HOLIDAYS);
    // Fri 4 → Fri 11: Mon 7 and Thu 10 are off → Tue, Wed, Fri
    assert.equal(workingDaysBetween('2026-12-04', '2026-12-11'), 3);
    assert.equal(workingDaysBetween('2026-12-11', '2026-12-04'), -3);
    // an explicit empty set ignores the registry
    assert.equal(workingDaysBetween('2026-12-04', '2026-12-11', new Set()), 5);
  });

  it('addWorkingDays (MD auto-shift)', () => {
    setPublicHolidays(DEC_HOLIDAYS);
    // Fri 4 + 2 working days: skip Sat, Sun, Mon 7 holiday → Tue 8, Wed 9
    assert.equal(addWorkingDays('2026-12-04', 2), '2026-12-09');
    // Wed 9 + 1: skip Thu 10 → Fri 11
    assert.equal(addWorkingDays('2026-12-09', 1), '2026-12-11');
  });

  it('shiftWorkingDays (Auto-SLA) both ways and snaps a day off forward', () => {
    setPublicHolidays(DEC_HOLIDAYS);
    assert.equal(shiftWorkingDays('2026-12-09', 1), '2026-12-11');
    assert.equal(shiftWorkingDays('2026-12-11', -2), '2026-12-08');
    assert.equal(shiftWorkingDays('2026-12-05', 0), '2026-12-08');
    assert.equal(shiftWorkingDays('2026-12-10', 0), '2026-12-11');
  });
});

function leave(date: string, type: string, deductMd = 1): EmployeeLeave {
  return { id: `l-${date}`, userId: 'p1', leaveDate: date, leaveType: type as EmployeeLeave['leaveType'], deductMd };
}

describe('leave types and weekly deductions', () => {
  it('normalizes stored and HR spellings', () => {
    assert.equal(normalizeLeaveType('ANNUAL'), 'VACATION');
    assert.equal(normalizeLeaveType('sick'), 'SICK');
    assert.equal(normalizeLeaveType('PERSONAL'), 'PERSONAL');
    assert.equal(normalizeLeaveType('nope'), null);
  });

  it('counts only that week, one day per date, and never a leave on a holiday or weekend', () => {
    setPublicHolidays(DEC_HOLIDAYS);
    const leaves = [
      leave('2026-12-08', 'VACATION'), // Tue: counts 1
      leave('2026-12-09', 'SICK', 0.5), // Wed: counts 0.5
      leave('2026-12-10', 'VACATION'), // Thu holiday: 0
      leave('2026-12-12', 'VACATION'), // Sat: 0
      leave('2026-12-01', 'VACATION'), // previous week: 0
    ];
    const d = weekDeductions(leaves, '2026-12-09');
    assert.equal(d.week, '2026-12-07');
    assert.equal(d.leaveDays, 1.5);
    assert.equal(d.holidayDays, 2);
    assert.deepEqual(d.holidayDates, ['2026-12-07', '2026-12-10']);
  });

  it('counts a per-person PUBLIC_HOLIDAY leave as a holiday, not leave', () => {
    const d = weekDeductions([leave('2026-12-08', 'PUBLIC_HOLIDAY')], '2026-12-08', new Set());
    assert.equal(d.leaveDays, 0);
    assert.equal(d.holidayDays, 1);
  });
});

describe('planNewWork weekly quota', () => {
  const person: Person = {
    id: 'p1',
    nickname: 'A',
    fullName: 'A',
    role: 'Dev',
    level: 'Mid',
    track: 'RND',
    plannedMd: 0,
  };

  it('uses leave and holidays of the planned week only', () => {
    setPublicHolidays(DEC_HOLIDAYS);
    const leaves = [leave('2026-12-08', 'VACATION'), leave('2026-11-30', 'VACATION')];
    // Mid = 4 MD/week; 2 holidays + 1 leave → 4 × 2/5 = 1.6
    const holidayWeek = planNewWork([person], [], undefined, leaves, '2026-12-09').rows[0]!;
    assert.equal(holidayWeek.quota, 1.6);
    // A normal week with no leave keeps the full quota (the old code subtracted every leave ever)
    const normalWeek = planNewWork([person], [], undefined, leaves, '2026-12-16').rows[0]!;
    assert.equal(normalWeek.quota, 4);
  });
});
