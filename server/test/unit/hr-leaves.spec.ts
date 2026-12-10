import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { endpointProblem, fillEndpoint } from '../../../shared/domain/data-sources';
import { expandHrLeave, mapHrLeaveType, parseHrLeavePage } from '../../../shared/domain/hr-leaves';
import { projectHrLeaves, stageHrLeaves } from '../../src/data/data-sources.repo';
import type { Queryable } from '../../src/db/db.service';

const HOLIDAYS = new Set(['2026-12-10', '2026-12-31', '2027-01-01']);

function hrRow(over: Record<string, unknown> = {}) {
  return {
    absentid: '2026-1',
    employeeId: 'E100',
    type_absent: { eventgrpid: 'F', tdesc: 'หยุดพักผ่อนประจำปี', edesc: 'Annual' },
    start_date: '2026-12-04',
    end_date: '2026-12-04',
    leave_format: '0',
    leave_hour: '0.00',
    leave_day: '1.00',
    cause_absent: 'private text',
    ...over,
  };
}

describe('HR leave payloads', () => {
  it('reads a Spring page and drops free-text reasons', () => {
    const page = parseHrLeavePage({ content: [hrRow(), { employeeId: '', start_date: 'x' }], last: false, totalElements: 7 });
    assert.equal(page.rawCount, 2);
    assert.equal(page.records.length, 1);
    assert.equal(page.last, false);
    assert.equal(page.totalElements, 7);
    const r = page.records[0]!;
    assert.deepEqual(
      { id: r.recordId, emp: r.employeeId, type: r.leaveType, label: r.typeLabel, days: r.leaveDays },
      { id: '2026-1', emp: 'E100', type: 'VACATION', label: 'หยุดพักผ่อนประจำปี', days: 1 },
    );
    assert.ok(!JSON.stringify(r).includes('private text'));
  });

  it('accepts a plain array as one last page', () => {
    const page = parseHrLeavePage([hrRow()]);
    assert.equal(page.last, true);
    assert.equal(page.records.length, 1);
  });

  it('maps HRPlus codes, then names, else OTHER', () => {
    assert.equal(mapHrLeaveType('B'), 'SICK');
    assert.equal(mapHrLeaveType('E'), 'PERSONAL');
    assert.equal(mapHrLeaveType('Z', 'ลาป่วยไม่รับค่าจ้าง'), 'SICK');
    assert.equal(mapHrLeaveType('Z', 'ลาอบรม'), 'TRAINING');
    assert.equal(mapHrLeaveType('Z', 'ลาบวช'), 'OTHER');
  });
});

describe('expanding a leave request into days', () => {
  const base = parseHrLeavePage([hrRow()]).records[0]!;

  it('skips the weekend inside a span (Fri–Mon, 2 days)', () => {
    const days = expandHrLeave({ ...base, startDate: '2026-12-04', endDate: '2026-12-07', leaveDays: 2 }, HOLIDAYS);
    assert.deepEqual(days, [
      { date: '2026-12-04', deductMd: 1 },
      { date: '2026-12-07', deductMd: 1 },
    ]);
  });

  it('skips company holidays and caps by the request total', () => {
    const days = expandHrLeave({ ...base, startDate: '2026-12-09', endDate: '2026-12-11', leaveDays: 1.5 }, HOLIDAYS);
    assert.deepEqual(days, [
      { date: '2026-12-09', deductMd: 1 },
      { date: '2026-12-11', deductMd: 0.5 },
    ]);
  });

  it('turns hourly leave into a share of the day', () => {
    const days = expandHrLeave({ ...base, leaveDays: 0, leaveHours: 4 }, HOLIDAYS);
    assert.deepEqual(days, [{ date: '2026-12-04', deductMd: 0.5 }]);
  });

  it('gives nothing for leave that falls only on days off', () => {
    assert.deepEqual(expandHrLeave({ ...base, startDate: '2026-12-31', endDate: '2027-01-03' }, HOLIDAYS), []);
  });
});

describe('endpoint templates', () => {
  it('fills and encodes placeholders', () => {
    assert.equal(
      fillEndpoint('https://hr.example/absent/start/{start}/end/{end}?page={page}&size={size}', {
        start: '2026-12-01',
        end: '2026-12-11',
        page: 2,
      }),
      'https://hr.example/absent/start/2026-12-01/end/2026-12-11?page=2&size=100',
    );
  });

  it('rejects unsafe or incomplete endpoints', () => {
    assert.equal(endpointProblem('https://hr.example/x?start={start}&end={end}'), null);
    assert.match(endpointProblem('ftp://hr.example/{start}/{end}') ?? '', /https/);
    assert.match(endpointProblem('https://u:p@hr.example/{start}/{end}') ?? '', /token/);
    assert.match(endpointProblem('https://hr.example/x') ?? '', /\{start\}/);
  });
});

/** Minimal in-memory stand-in for the three tables the leave sync touches. */
function fakeDb() {
  const staged = new Map<string, Record<string, unknown>>();
  const leaves = new Map<string, Record<string, unknown>>(); // key user|date
  const people = new Map<string, string>([['E100', 'p1']]); // hr code -> person
  const db: Queryable = {
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const s = sql.replace(/\s+/g, ' ').trim();
      if (s.startsWith('INSERT INTO hr_leave_records')) {
        const [source_id, record_id, employee_id, start_date, end_date, leave_type, type_label, leave_days, leave_hours] = params;
        staged.set(`${source_id}|${record_id}`, { source_id, record_id, employee_id, start_date, end_date, leave_type, type_label, leave_days, leave_hours });
        return [];
      }
      if (s.startsWith('DELETE FROM hr_leave_records')) {
        const [source, start, end, keep] = params as [string, string, string, string[]];
        const out: T[] = [];
        for (const [k, r] of staged) {
          if (r['source_id'] === source && String(r['start_date']) >= start && String(r['start_date']) <= end && !keep.includes(String(r['record_id']))) {
            staged.delete(k);
            out.push({ record_id: r['record_id'] } as T);
          }
        }
        return out;
      }
      if (s.startsWith('SELECT r.*, p.id AS person_id')) {
        return [...staged.values()]
          .filter((r) => r['source_id'] === params[0])
          .map((r) => ({ ...r, person_id: people.get(String(r['employee_id'])) ?? null })) as T[];
      }
      if (s.startsWith('DELETE FROM employee_leaves WHERE source = $1 AND NOT')) {
        const [source, keep] = params as [string, string[]];
        const out: T[] = [];
        for (const [k, r] of leaves) {
          if (r['source'] === source && !keep.includes(String(r['id']))) {
            leaves.delete(k);
            out.push({ id: r['id'] } as T);
          }
        }
        return out;
      }
      if (s.startsWith('INSERT INTO employee_leaves')) {
        const [id, user, date, type, deduct, reason, source, ref] = params;
        const key = `${user}|${date}`;
        const existing = leaves.get(key);
        if (existing && existing['source'] === 'manual') return [];
        leaves.set(key, { id, user, date, type, deduct, reason, source, ref });
        return [{ id } as T];
      }
      throw new Error(`unexpected SQL: ${s.slice(0, 60)}`);
    },
  } as Queryable;
  return { db, staged, leaves, people };
}

describe('leave sync into the leave calendar', () => {
  const range = { start: '2026-12-01', end: '2026-12-31' };
  const rec = (over: Record<string, unknown>) => parseHrLeavePage([hrRow(over)]).records[0]!;

  it('writes matched days, counts unmatched codes, keeps manual days, and removes cancelled leave', async () => {
    const { db, leaves } = fakeDb();
    leaves.set('p1|2026-12-07', { id: 'manual-1', source: 'manual' });
    await stageHrLeaves(db, 'hr', range, [
      rec({ absentid: 'a1', start_date: '2026-12-04', end_date: '2026-12-07', leave_day: '2.00' }),
      rec({ absentid: 'a2', employeeId: 'E999' }),
    ]);
    const first = await projectHrLeaves(db, 'hr', HOLIDAYS);
    assert.deepEqual(first, { leaveDays: 1, employees: 1, unmatchedEmployees: 1, removed: 0, keptManual: 1 });
    assert.equal(leaves.get('p1|2026-12-04')?.['source'], 'hr');
    assert.equal(leaves.get('p1|2026-12-07')?.['id'], 'manual-1');

    // a1 cancelled in HR: the next sync of the range no longer returns it
    const staged = await stageHrLeaves(db, 'hr', range, [rec({ absentid: 'a2', employeeId: 'E999' })]);
    assert.equal(staged.removed, 1);
    const second = await projectHrLeaves(db, 'hr', HOLIDAYS);
    assert.equal(second.removed, 1);
    assert.equal(leaves.has('p1|2026-12-04'), false);
    assert.equal(leaves.get('p1|2026-12-07')?.['id'], 'manual-1');
  });
});
