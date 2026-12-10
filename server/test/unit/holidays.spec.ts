import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  holidaySyncRange,
  isIsoDate,
  isWeekendDate,
  parseHrPlusHolidays,
  toIsoDate,
} from '../../../shared/domain/holidays';
import { applyHrPlusHolidays } from '../../src/data/holidays.repo';
import type { Queryable } from '../../src/db/db.service';

const HRPLUS_SAMPLE = [
  { holidayId: '01', dateId: '2026-01-01', tdesc: 'วันขึ้นปีใหม่', edesc: 'New Year’s Day' },
  { holidayId: '01', dateId: '2026-04-13', tdesc: 'วันสงกรานต์', edesc: 'Songkran Festival Day' },
  { holidayId: '01', dateId: 'not-a-date', tdesc: 'x', edesc: 'x' },
  { holidayId: '01', dateId: '2026-02-30', tdesc: 'bad day', edesc: '' },
];

describe('HRPlus holiday parsing', () => {
  it('reads dateId / tdesc / edesc and skips bad dates', () => {
    const days = parseHrPlusHolidays(HRPLUS_SAMPLE);
    assert.deepEqual(days, [
      { date: '2026-01-01', nameTh: 'วันขึ้นปีใหม่', nameEn: 'New Year’s Day', calendarId: '01' },
      { date: '2026-04-13', nameTh: 'วันสงกรานต์', nameEn: 'Songkran Festival Day', calendarId: '01' },
    ]);
  });

  it('accepts a { data: [...] } envelope and rejects anything else', () => {
    assert.equal(parseHrPlusHolidays({ data: HRPLUS_SAMPLE }).length, 2);
    assert.throws(() => parseHrPlusHolidays({ message: 'unauthorized' }));
  });

  it('falls back to the English name when the Thai one is empty', () => {
    const [day] = parseHrPlusHolidays([{ dateId: '2026-05-01', tdesc: '', edesc: 'Labour Day' }]);
    assert.equal(day?.nameTh, 'Labour Day');
    assert.equal(day?.calendarId, null);
  });

  it('builds the HRPlus-style window for a year', () => {
    assert.deepEqual(holidaySyncRange(2026), { start: '2025-12-28', end: '2027-01-02' });
  });

  it('validates and normalizes dates', () => {
    assert.equal(isIsoDate('2026-12-10'), true);
    assert.equal(isIsoDate('2026-13-01'), false);
    assert.equal(isIsoDate(20261210), false);
    assert.equal(toIsoDate('2026-12-10'), '2026-12-10');
    assert.equal(toIsoDate(new Date(2026, 11, 10)), '2026-12-10');
    assert.equal(isWeekendDate('2026-12-12'), true);
    assert.equal(isWeekendDate('2026-12-10'), false);
  });
});

interface FakeRow {
  holiday_date: string;
  name_th: string;
  name_en: string;
  source: 'hrplus' | 'manual';
  calendar_id: string | null;
  active: boolean;
  note: string | null;
  locally_edited: boolean;
  synced_at: string | null;
  updated_by: string | null;
  updated_at: string;
}

function row(date: string, name: string, extra: Partial<FakeRow> = {}): FakeRow {
  return {
    holiday_date: date,
    name_th: name,
    name_en: '',
    source: 'hrplus',
    calendar_id: '01',
    active: true,
    note: null,
    locally_edited: false,
    synced_at: null,
    updated_by: null,
    updated_at: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

/** Records writes; SELECT returns the given rows. */
function fakeDb(rows: FakeRow[]): { db: Queryable; writes: { sql: string; params: unknown[] }[] } {
  const writes: { sql: string; params: unknown[] }[] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (/^\s*SELECT/i.test(sql)) return rows as never[];
      writes.push({ sql: sql.trim().split(/\s+/)[0]!.toUpperCase(), params });
      return [];
    },
  } as Queryable;
  return { db, writes };
}

describe('applyHrPlusHolidays', () => {
  const range = { start: '2025-12-28', end: '2027-01-02' };

  it('adds new days, refreshes untouched HRPlus days, keeps local ones, removes dropped ones', async () => {
    const { db, writes } = fakeDb([
      row('2026-01-01', 'วันขึ้นปีใหม่'), // same → unchanged
      row('2026-04-13', 'สงกรานต์ (เก่า)'), // renamed in HRPlus → updated
      row('2026-05-01', 'วันแรงงาน', { source: 'manual' }), // manual on an HRPlus date → kept
      row('2026-06-01', 'วันที่ HR ลบ'), // no longer in HRPlus → removed
      row('2026-07-01', 'แก้เองแล้ว', { locally_edited: true }), // edited here → kept
    ]);
    const incoming = [
      { date: '2026-01-01', nameTh: 'วันขึ้นปีใหม่', nameEn: '', calendarId: '01' },
      { date: '2026-04-13', nameTh: 'วันสงกรานต์', nameEn: 'Songkran', calendarId: '01' },
      { date: '2026-05-01', nameTh: 'วันแรงงานแห่งชาติ', nameEn: 'Labour Day', calendarId: '01' },
      { date: '2026-12-10', nameTh: 'วันรัฐธรรมนูญ', nameEn: 'Constitution Day', calendarId: '01' },
      { date: '2030-01-01', nameTh: 'นอกช่วง', nameEn: '', calendarId: '01' },
    ];
    const result = await applyHrPlusHolidays(db, range, incoming, 'admin-1');
    assert.deepEqual(
      { added: result.added, updated: result.updated, unchanged: result.unchanged, removed: result.removed, keptLocal: result.keptLocal },
      { added: 1, updated: 1, unchanged: 1, removed: 1, keptLocal: 2 },
    );
    assert.equal(result.fetched, 5);
    const deletes = writes.filter((w) => w.sql === 'DELETE');
    assert.deepEqual(deletes.map((w) => w.params[0]), ['2026-06-01']);
    const inserts = writes.filter((w) => w.sql === 'INSERT');
    assert.deepEqual(inserts.map((w) => w.params[0]), ['2026-12-10']);
  });

  it('removes nothing when HRPlus returns no day in the range', async () => {
    const { db, writes } = fakeDb([row('2026-01-01', 'วันขึ้นปีใหม่')]);
    const result = await applyHrPlusHolidays(db, range, [], null);
    assert.equal(result.removed, 0);
    assert.equal(writes.length, 0);
  });
});
