import type { HolidaySource, HolidaySyncResult, HrPlusHoliday, PublicHoliday } from '../../../shared/domain/holidays';
import { toIsoDate } from '../../../shared/domain/holidays';
import type { Queryable } from '../db/db.service';

interface HolidayRow {
  holiday_date: string | Date;
  name_th: string;
  name_en: string;
  source: HolidaySource;
  calendar_id: string | null;
  active: boolean;
  note: string | null;
  locally_edited: boolean;
  synced_at: Date | string | null;
  updated_by: string | null;
  updated_at: Date | string;
}

const COLUMNS =
  'holiday_date, name_th, name_en, source, calendar_id, active, note, locally_edited, synced_at, updated_by, updated_at';

function iso(value: Date | string | null): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function toHoliday(r: HolidayRow): PublicHoliday {
  return {
    date: toIsoDate(r.holiday_date),
    nameTh: r.name_th,
    nameEn: r.name_en ?? '',
    source: r.source,
    active: Boolean(r.active),
    note: r.note,
    locallyEdited: Boolean(r.locally_edited),
    syncedAt: iso(r.synced_at),
    updatedBy: r.updated_by,
    updatedAt: iso(r.updated_at) ?? '',
  };
}

export async function listHolidays(
  db: Queryable,
  range: { start?: string; end?: string; activeOnly?: boolean } = {},
): Promise<PublicHoliday[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (range.start) {
    params.push(range.start);
    where.push(`holiday_date >= $${params.length}`);
  }
  if (range.end) {
    params.push(range.end);
    where.push(`holiday_date <= $${params.length}`);
  }
  if (range.activeOnly) where.push('active');
  const rows = await db.query<HolidayRow>(
    `SELECT ${COLUMNS} FROM public_holidays ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY holiday_date`,
    params,
  );
  return rows.map(toHoliday);
}

export async function getHoliday(db: Queryable, date: string): Promise<PublicHoliday | null> {
  const rows = await db.query<HolidayRow>(`SELECT ${COLUMNS} FROM public_holidays WHERE holiday_date = $1`, [date]);
  return rows[0] ? toHoliday(rows[0]) : null;
}

/** Adds a manual day. Returns null when the date already has a holiday. */
export async function createHoliday(
  db: Queryable,
  input: { date: string; nameTh: string; nameEn?: string; note?: string | null; active?: boolean },
  actorId: string | null,
): Promise<PublicHoliday | null> {
  const rows = await db.query<HolidayRow>(
    `INSERT INTO public_holidays (holiday_date, name_th, name_en, source, active, note, updated_by)
     VALUES ($1, $2, $3, 'manual', $4, $5, $6)
     ON CONFLICT (holiday_date) DO NOTHING
     RETURNING ${COLUMNS}`,
    [input.date, input.nameTh, input.nameEn ?? '', input.active ?? true, input.note ?? null, actorId],
  );
  return rows[0] ? toHoliday(rows[0]) : null;
}

/**
 * Edits a day. Editing an HRPlus day marks it locally edited, so a later sync keeps the change.
 * Returns null when the date has no holiday.
 */
export async function updateHoliday(
  db: Queryable,
  date: string,
  input: { nameTh?: string; nameEn?: string; note?: string | null; active?: boolean },
  actorId: string | null,
): Promise<PublicHoliday | null> {
  const sets: string[] = [];
  const params: unknown[] = [date];
  const set = (column: string, value: unknown) => {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  };
  if (input.nameTh !== undefined) set('name_th', input.nameTh);
  if (input.nameEn !== undefined) set('name_en', input.nameEn);
  if (input.note !== undefined) set('note', input.note);
  if (input.active !== undefined) set('active', input.active);
  if (sets.length === 0) return getHoliday(db, date);
  set('updated_by', actorId);
  const rows = await db.query<HolidayRow>(
    `UPDATE public_holidays
        SET ${sets.join(', ')}, updated_at = now(),
            locally_edited = locally_edited OR source = 'hrplus'
      WHERE holiday_date = $1
      RETURNING ${COLUMNS}`,
    params,
  );
  return rows[0] ? toHoliday(rows[0]) : null;
}

/** Removes a day. Returns the removed row, or null when there was none. */
export async function deleteHoliday(db: Queryable, date: string): Promise<PublicHoliday | null> {
  const rows = await db.query<HolidayRow>(
    `DELETE FROM public_holidays WHERE holiday_date = $1 RETURNING ${COLUMNS}`,
    [date],
  );
  return rows[0] ? toHoliday(rows[0]) : null;
}

/**
 * Brings HRPlus days for [start, end] into the calendar.
 * - new date → added as an HRPlus day
 * - HRPlus day not edited here → name refreshed (and switched back on)
 * - manual day, or HRPlus day an admin edited → kept as is
 * - HRPlus day (not edited here) in the range that HRPlus no longer lists → removed,
 *   unless HRPlus listed no day at all in the range
 * Run inside a transaction.
 */
export async function applyHrPlusHolidays(
  db: Queryable,
  range: { start: string; end: string },
  incoming: HrPlusHoliday[],
  actorId: string | null,
): Promise<HolidaySyncResult> {
  const existing = new Map(
    (await listHolidays(db, { start: range.start, end: range.end })).map((h) => [h.date, h] as const),
  );
  const result: HolidaySyncResult = {
    start: range.start,
    end: range.end,
    fetched: incoming.length,
    added: 0,
    updated: 0,
    unchanged: 0,
    removed: 0,
    keptLocal: 0,
  };
  const seen = new Set<string>();
  for (const day of incoming) {
    if (day.date < range.start || day.date > range.end) continue;
    seen.add(day.date);
    const current = existing.get(day.date);
    if (!current) {
      await db.query(
        `INSERT INTO public_holidays (holiday_date, name_th, name_en, source, calendar_id, active, synced_at, updated_by)
         VALUES ($1, $2, $3, 'hrplus', $4, true, now(), $5)`,
        [day.date, day.nameTh, day.nameEn, day.calendarId, actorId],
      );
      result.added += 1;
      continue;
    }
    if (current.source !== 'hrplus' || current.locallyEdited) {
      result.keptLocal += 1;
      continue;
    }
    const same = current.nameTh === day.nameTh && current.nameEn === day.nameEn && current.active;
    await db.query(
      `UPDATE public_holidays
          SET name_th = $2, name_en = $3, calendar_id = $4, active = true, synced_at = now()
              ${same ? '' : ', updated_by = $5, updated_at = now()'}
        WHERE holiday_date = $1`,
      same ? [day.date, day.nameTh, day.nameEn, day.calendarId] : [day.date, day.nameTh, day.nameEn, day.calendarId, actorId],
    );
    if (same) result.unchanged += 1;
    else result.updated += 1;
  }
  // An empty answer is more likely an HRPlus problem than a year with no holidays: remove nothing.
  if (seen.size === 0) return result;
  for (const [date, current] of existing) {
    if (seen.has(date)) continue;
    if (current.source !== 'hrplus') continue;
    if (current.locallyEdited) {
      result.keptLocal += 1;
      continue;
    }
    await db.query('DELETE FROM public_holidays WHERE holiday_date = $1', [date]);
    result.removed += 1;
  }
  return result;
}
