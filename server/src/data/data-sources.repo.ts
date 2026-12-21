import {
  DataSourceKind,
  DataSourceView,
  HrEmployeeMapping,
} from '../../../shared/domain/data-sources';
import { HrLeaveRecord, expandHrLeave } from '../../../shared/domain/hr-leaves';
import { HolidaySet } from '../../../shared/domain/work-calendar';
import { decryptSecret, encryptSecret } from '../common/crypto';
import { Queryable } from '../db/db.service';

export interface DataSourceRow {
  id: string;
  kind: DataSourceKind;
  name: string;
  endpoint_url: string;
  token_enc: string | null;
  enabled: boolean;
  auto_sync: boolean;
  last_sync_at: Date | string | null;
  last_status: 'ok' | 'error' | null;
  last_message: string | null;
  updated_by: string | null;
  updated_at: Date | string | null;
}

function iso(value: Date | string | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export function dataSourceView(row: DataSourceRow): DataSourceView {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    endpointUrl: row.endpoint_url,
    hasToken: Boolean(row.token_enc),
    enabled: row.enabled,
    autoSync: row.auto_sync,
    lastSyncAt: iso(row.last_sync_at),
    lastStatus: row.last_status,
    lastMessage: row.last_message,
    updatedBy: row.updated_by,
    updatedAt: iso(row.updated_at),
  };
}

export function dataSourceToken(row: DataSourceRow | null, key: string, prevKeys: readonly string[] = []): string {
  if (!row?.token_enc) return '';
  try {
    return decryptSecret(row.token_enc, key, prevKeys);
  } catch {
    return '';
  }
}

export async function listDataSources(db: Queryable, kind?: DataSourceKind): Promise<DataSourceRow[]> {
  return kind
    ? db.query<DataSourceRow>('SELECT * FROM data_sources WHERE kind = $1 ORDER BY created_at, id', [kind])
    : db.query<DataSourceRow>('SELECT * FROM data_sources ORDER BY kind, created_at, id');
}

/** Non-secret leave-sync summary any signed-in role may read (no names, URLs, tokens or messages). */
export interface LeaveSyncStatus {
  /** Most recent sync time across enabled leave sources, or null when never synced. */
  lastSyncAt: string | null;
  /** Number of enabled leave sources. */
  sourceCount: number;
  /** Status of the most recently synced source; null when nothing has synced yet. */
  lastStatus: 'ok' | 'error' | null;
  /** Active people with no HR employee code: their leave is never synced. */
  unmappedPeople: number;
  /** Distinct HR employee codes the leave source has returned. */
  hrEmployeeCodes: number;
}

export async function leaveSyncStatus(db: Queryable): Promise<LeaveSyncStatus> {
  const enabled = (await listDataSources(db, 'leaves')).filter((row) => row.enabled);
  let latest: { at: string; status: 'ok' | 'error' | null } | null = null;
  for (const row of enabled) {
    const at = iso(row.last_sync_at);
    if (at && (!latest || Date.parse(at) > Date.parse(latest.at))) latest = { at, status: row.last_status };
  }
  const unmapped = await db.query<{ n: string | number }>(
    'SELECT count(*) AS n FROM people WHERE active AND hr_employee_id IS NULL',
  );
  const codes = await db.query<{ n: string | number }>(
    'SELECT count(DISTINCT employee_id) AS n FROM hr_leave_records',
  );
  return {
    lastSyncAt: latest?.at ?? null,
    sourceCount: enabled.length,
    lastStatus: latest?.status ?? null,
    unmappedPeople: Number(unmapped[0]?.n ?? 0),
    hrEmployeeCodes: Number(codes[0]?.n ?? 0),
  };
}

export async function getDataSource(db: Queryable, id: string): Promise<DataSourceRow | null> {
  const rows = await db.query<DataSourceRow>('SELECT * FROM data_sources WHERE id = $1', [id]);
  return rows[0] ?? null;
}

export async function insertDataSource(
  db: Queryable,
  input: {
    id: string;
    kind: DataSourceKind;
    name: string;
    endpointUrl: string;
    token: string;
    enabled: boolean;
    autoSync: boolean;
    actor: string | null;
    encKey: string;
  },
): Promise<DataSourceRow | null> {
  const rows = await db.query<DataSourceRow>(
    `INSERT INTO data_sources (id, kind, name, endpoint_url, token_enc, enabled, auto_sync, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING
     RETURNING *`,
    [
      input.id,
      input.kind,
      input.name,
      input.endpointUrl,
      input.token ? encryptSecret(input.token, input.encKey) : null,
      input.enabled,
      input.autoSync,
      input.actor,
    ],
  );
  return rows[0] ?? null;
}

export async function updateDataSource(
  db: Queryable,
  id: string,
  input: {
    name: string;
    endpointUrl: string;
    /** undefined keeps the stored token; '' removes it. */
    token: string | undefined;
    enabled: boolean;
    autoSync: boolean;
    actor: string | null;
    encKey: string;
  },
): Promise<DataSourceRow | null> {
  const tokenSql = input.token === undefined ? 'token_enc' : '$5';
  const params: unknown[] = [id, input.name, input.endpointUrl, input.enabled];
  if (input.token !== undefined) params.push(input.token ? encryptSecret(input.token, input.encKey) : null);
  params.push(input.autoSync, input.actor);
  const n = params.length;
  const rows = await db.query<DataSourceRow>(
    `UPDATE data_sources
        SET name = $2, endpoint_url = $3, enabled = $4, token_enc = ${tokenSql},
            auto_sync = $${n - 1}, updated_by = $${n}, updated_at = now()
      WHERE id = $1
      RETURNING *`,
    params,
  );
  return rows[0] ?? null;
}

export async function deleteDataSource(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>('DELETE FROM data_sources WHERE id = $1 RETURNING id', [id]);
  if (rows.length > 0) {
    await db.query('DELETE FROM employee_leaves WHERE source = $1', [id]);
  }
  return rows.length > 0;
}

export async function recordSyncOutcome(
  db: Queryable,
  id: string,
  status: 'ok' | 'error',
  message: string,
): Promise<void> {
  await db.query(
    `UPDATE data_sources SET last_sync_at = now(), last_status = $2, last_message = $3 WHERE id = $1`,
    [id, status, message.slice(0, 500)],
  );
}

/**
 * Stores the leave records fetched for [start, end]: upserts them and deletes this source's
 * records in that range that the source no longer returns (cancelled requests).
 */
export async function stageHrLeaves(
  db: Queryable,
  sourceId: string,
  range: { start: string; end: string },
  records: readonly HrLeaveRecord[],
): Promise<{ removed: number }> {
  const seen = new Set<string>();
  for (const r of records) {
    if (seen.has(r.recordId)) continue;
    seen.add(r.recordId);
    await db.query(
      `INSERT INTO hr_leave_records
         (source_id, record_id, employee_id, start_date, end_date, leave_type, type_label, leave_days, leave_hours, synced_at)
       VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9, now())
       ON CONFLICT (source_id, record_id) DO UPDATE SET
         employee_id = EXCLUDED.employee_id,
         start_date = EXCLUDED.start_date,
         end_date = EXCLUDED.end_date,
         leave_type = EXCLUDED.leave_type,
         type_label = EXCLUDED.type_label,
         leave_days = EXCLUDED.leave_days,
         leave_hours = EXCLUDED.leave_hours,
         synced_at = now()`,
      [sourceId, r.recordId, r.employeeId, r.startDate, r.endDate, r.leaveType, r.typeLabel || null, r.leaveDays, r.leaveHours],
    );
  }
  const removed = await db.query<{ record_id: string }>(
    `DELETE FROM hr_leave_records
      WHERE source_id = $1
        AND start_date >= $2::date AND start_date <= $3::date
        AND NOT (record_id = ANY($4::text[]))
      RETURNING record_id`,
    [sourceId, range.start, range.end, [...seen]],
  );
  return { removed: removed.length };
}

interface StagedRow {
  source_id: string;
  record_id: string;
  employee_id: string;
  start_date: string;
  end_date: string;
  leave_type: string;
  type_label: string | null;
  leave_days: string | number;
  leave_hours: string | number;
  person_id: string | null;
}

/**
 * Rebuilds the synced rows of employee_leaves for one source from its staged records: one row per
 * working day for people with a matching HR employee code. A manual row on the same day wins.
 */
export async function projectHrLeaves(
  db: Queryable,
  sourceId: string,
  holidays: HolidaySet,
): Promise<{ leaveDays: number; employees: number; unmatchedEmployees: number; removed: number; keptManual: number }> {
  const staged = await db.query<StagedRow>(
    `SELECT r.*, p.id AS person_id
       FROM hr_leave_records r
       LEFT JOIN people p ON p.hr_employee_id = r.employee_id
      WHERE r.source_id = $1
      ORDER BY r.start_date, r.record_id`,
    [sourceId],
  );
  const wanted = new Map<string, { id: string; userId: string; date: string; type: string; deduct: number; ref: string; label: string | null }>();
  const matched = new Set<string>();
  const unmatched = new Set<string>();
  for (const row of staged) {
    if (!row.person_id) {
      unmatched.add(row.employee_id);
      continue;
    }
    matched.add(row.employee_id);
    const record: HrLeaveRecord = {
      recordId: row.record_id,
      employeeId: row.employee_id,
      startDate: String(row.start_date).slice(0, 10),
      endDate: String(row.end_date).slice(0, 10),
      leaveType: row.leave_type as HrLeaveRecord['leaveType'],
      typeLabel: row.type_label ?? '',
      leaveDays: Number(row.leave_days),
      leaveHours: Number(row.leave_hours),
    };
    for (const day of expandHrLeave(record, holidays)) {
      const key = `${row.person_id}|${day.date}`;
      const prev = wanted.get(key);
      const deduct = Math.min(1, (prev?.deduct ?? 0) + day.deductMd);
      wanted.set(key, {
        id: `hr:${sourceId}:${row.person_id}:${day.date}`,
        userId: row.person_id,
        date: day.date,
        type: prev?.type ?? record.leaveType,
        deduct,
        ref: prev ? `${prev.ref},${row.record_id}` : row.record_id,
        label: prev?.label ?? row.type_label,
      });
    }
  }

  const ids = [...wanted.values()].map((w) => w.id);
  const removed = await db.query<{ id: string }>(
    `DELETE FROM employee_leaves WHERE source = $1 AND NOT (id = ANY($2::text[])) RETURNING id`,
    [sourceId, ids],
  );
  let written = 0;
  let keptManual = 0;
  for (const w of wanted.values()) {
    const rows = await db.query<{ id: string }>(
      `INSERT INTO employee_leaves (id, user_id, leave_date, leave_type, deduct_md, reason, source, source_ref)
       VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8)
       ON CONFLICT (user_id, leave_date) DO UPDATE SET
         id = EXCLUDED.id,
         leave_type = EXCLUDED.leave_type,
         deduct_md = EXCLUDED.deduct_md,
         reason = EXCLUDED.reason,
         source = EXCLUDED.source,
         source_ref = EXCLUDED.source_ref
       WHERE employee_leaves.source <> 'manual'
       RETURNING id`,
      [w.id, w.userId, w.date, w.type, w.deduct, w.label, sourceId, w.ref],
    );
    if (rows.length > 0) written += 1;
    else keptManual += 1;
  }
  return { leaveDays: written, employees: matched.size, unmatchedEmployees: unmatched.size, removed: removed.length, keptManual };
}

/** HR employee codes seen in staged leave, with the person each maps to (if any). */
export async function listHrEmployeeMappings(db: Queryable): Promise<HrEmployeeMapping[]> {
  const rows = await db.query<{
    employee_id: string;
    person_id: string | null;
    person_name: string | null;
    records: string | number;
    last_date: string | null;
  }>(
    `SELECT e.employee_id, p.id AS person_id,
            COALESCE(NULLIF(p.nickname, ''), p.full_name) AS person_name,
            e.records, e.last_date
       FROM (
         SELECT employee_id, count(*) AS records, max(end_date)::text AS last_date
           FROM hr_leave_records GROUP BY employee_id
         UNION ALL
         SELECT hr_employee_id, 0, NULL FROM people
          WHERE hr_employee_id IS NOT NULL
            AND hr_employee_id NOT IN (SELECT employee_id FROM hr_leave_records)
       ) e
       LEFT JOIN people p ON p.hr_employee_id = e.employee_id
      ORDER BY (p.id IS NULL) DESC, e.employee_id`,
  );
  return rows.map((r) => ({
    employeeId: r.employee_id,
    personId: r.person_id,
    personName: r.person_name,
    records: Number(r.records),
    lastDate: r.last_date,
  }));
}

/** Links (or with personId null, unlinks) an HR employee code. A code belongs to one person. */
export async function setHrEmployeeMapping(db: Queryable, employeeId: string, personId: string | null): Promise<boolean> {
  await db.query('UPDATE people SET hr_employee_id = NULL WHERE hr_employee_id = $1', [employeeId]);
  if (!personId) return true;
  const rows = await db.query<{ id: string }>(
    'UPDATE people SET hr_employee_id = $2 WHERE id = $1 RETURNING id',
    [personId, employeeId],
  );
  return rows.length > 0;
}

/** Ids of leave sources (for re-projecting after a mapping change). */
export async function leaveSourceIds(db: Queryable): Promise<string[]> {
  const rows = await db.query<{ id: string }>(`SELECT id FROM data_sources WHERE kind = 'leaves' ORDER BY id`);
  return rows.map((r) => r.id);
}
