import { closedWindowStart } from '../../../shared/domain/closed-window';
import { Ticket } from '../../../shared/domain/models';
import { STALE_OVERDUE_DAYS } from '../../../shared/domain/work-views';
import { autoResumeOnDelivery, todayInBangkok } from '../../../shared/domain/workflow';
import { ListFilterPredicate, ListSortDir } from '../common/list-query';
import { Queryable } from '../db/db.service';
import { FORMER_MEMBERS_SQL } from './people.repo';
import { SyncRunRow, WorkItemRow, ticketFromRow } from './types';

export async function listWorkItems(db: Queryable): Promise<Ticket[]> {
  const rows = await db.query<WorkItemRow>('SELECT * FROM work_items WHERE deleted_at IS NULL ORDER BY id');
  return rows.map(ticketFromRow);
}

/** Hard ceiling for one workspace slice: a guard against runaway memory, far above one year of tickets. */
export const MAX_WORKSPACE_ROWS = 50_000;

export type WorkspaceTicketMode = 'all' | 'rd';

/**
 * Bootstrap / hub slice — กรองตามช่วงเวลาและไม่ SELECT * ทั้งตาราง
 * - ใบปิดจากซิงก์: เฉพาะที่ปิดภายใน ช่วงใบปิด (closedSince ค่าเริ่ม 1 ม.ค. ของปีนี้)
 * - ใบปิดที่สร้างในสกอร์การ์ด (source = local) คงไว้เสมอ เพื่อให้ซีดเดโมและคะแนนไม่หายเมื่อวันที่ปิดเลย 180 วัน
 * - ใบเปิด: เฉพาะที่มีความเคลื่อนไหว/กำหนดส่งภายใน openWithinDays (ค่าเริ่ม 365 วัน) หรือ local
 * - ตัดใบงานจากโปรเจกต์ที่ถูกปิดใช้งานในแคตตาล็อก (inactiveProjectKeys)
 * - จำกัดจำนวนแถวสูงสุด (maxRows, ค่าเริ่ม 2,500) และตัด note ยาวออกเพื่อลดขนาด JSON payload
 */
export async function listWorkItemsForWorkspace(
  db: Queryable,
  opts: {
    mode: WorkspaceTicketMode;
    activePeopleIds: readonly string[];
    allowedAssigneeIds?: readonly string[] | null;
    /** Always merge open & recent closed tickets assigned to the signed-in user so LIMIT maxRows never evicts personal work. */
    alwaysIncludeAssigneeId?: string | null;
    selfClosedWithinDays?: number;
    inactiveProjectKeys?: readonly string[];
    /** First closing day (YYYY-MM-DD) of the window; defaults to 1 January of this year. */
    closedSince?: string;
    openWithinDays?: number;
    maxRows?: number;
    /** Delta mode: only rows changed after this instant (see listWorkItemsDelta). */
    updatedSince?: Date;
    /** Closed tickets only, so the row cap is spent on them rather than on open work. */
    closedOnly?: boolean;
    /** Leave out unassigned rows (per-person lists), so they do not use up the row cap. */
    excludeUnassigned?: boolean;
  },
): Promise<{ tickets: Ticket[]; truncated: boolean }> {
  const closedSince = opts.closedSince ?? closedWindowStart(todayInBangkok());
  const openDays = Math.max(60, opts.openWithinDays ?? 365);
  const selfClosedDays = Math.max(90, opts.selfClosedWithinDays ?? 365);
  const maxRows = Math.max(100, Math.min(MAX_WORKSPACE_ROWS, opts.maxRows ?? 2_500));
  const selfId = opts.alwaysIncludeAssigneeId?.trim() || '';
  const inactive = (opts.inactiveProjectKeys ?? []).map((s) => s.trim()).filter(Boolean);

  let mainRows: WorkItemRow[] = [];
  let truncated = false;

  if (opts.allowedAssigneeIds == null || opts.allowedAssigneeIds.length > 0) {
    const params: unknown[] = [closedSince, openDays];
    const where: string[] = [
      'deleted_at IS NULL',
      `(
        (closed = true AND (
          source = 'local'
          OR closed_on >= $1::date
        ))
        OR (
          closed = false
          AND (
            source = 'local'
            OR updated_at >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))
            OR COALESCE(due_on,'') >= to_char(CURRENT_DATE - ($2::int * INTERVAL '1 day'), 'YYYY-MM-DD')
            OR COALESCE(first_due_on,'') >= to_char(CURRENT_DATE - ($2::int * INTERVAL '1 day'), 'YYYY-MM-DD')
          )
        )
      )`,
    ];

    if (opts.mode === 'rd') {
      params.push(opts.activePeopleIds);
      where.push(
        `(track = 'RD' OR (assignee_id <> '' AND assignee_id = ANY($${params.length}::text[])) OR assignee_id IN (${FORMER_MEMBERS_SQL}))`,
      );
    }

    if (opts.allowedAssigneeIds != null) {
      params.push(opts.allowedAssigneeIds);
      where.push(
        opts.excludeUnassigned
          ? `assignee_id = ANY($${params.length}::text[])`
          : `(assignee_id = '' OR assignee_id = ANY($${params.length}::text[]))`,
      );
    }

    if (inactive.length > 0) {
      params.push(inactive);
      where.push(`NOT (COALESCE(op_project,'') = ANY($${params.length}::text[]))`);
    }

    if (opts.updatedSince) {
      params.push(opts.updatedSince.toISOString());
      where.push(`updated_at > $${params.length}::timestamptz`);
    }

    if (opts.closedOnly) {
      where.push('closed = true');
    }

    params.push(maxRows + 1);
    const sql = `SELECT * FROM work_items
      WHERE ${where.join(' AND ')}
      ORDER BY closed ASC, updated_at DESC, id ASC
      LIMIT $${params.length}`;
    const rows = await db.query<WorkItemRow>(sql, params);
    truncated = rows.length > maxRows;
    mainRows = truncated ? rows.slice(0, maxRows) : rows;
  }

  let mergedRows = mainRows;
  if (selfId) {
    const selfParams: unknown[] = [selfId, selfClosedDays];
    const selfWhere: string[] = [
      'deleted_at IS NULL',
      'assignee_id = $1',
      `(
        closed = false
        OR source = 'local'
        OR COALESCE(closed_on, (updated_at AT TIME ZONE 'Asia/Bangkok')::date) >= (CURRENT_DATE - ($2::int * INTERVAL '1 day'))::date
      )`,
    ];
    if (inactive.length > 0) {
      selfParams.push(inactive);
      selfWhere.push(`NOT (COALESCE(op_project,'') = ANY($${selfParams.length}::text[]))`);
    }
    if (opts.updatedSince) {
      selfParams.push(opts.updatedSince.toISOString());
      selfWhere.push(`updated_at > $${selfParams.length}::timestamptz`);
    }
    const selfRows = await db.query<WorkItemRow>(
      `SELECT * FROM work_items
       WHERE ${selfWhere.join(' AND ')}
       ORDER BY closed ASC, updated_at DESC, id ASC
       LIMIT 1000`,
      selfParams,
    );
    if (selfRows.length > 0) {
      const seenIds = new Set(mainRows.map((row) => row.id));
      mergedRows = [...mainRows];
      for (const row of selfRows) {
        if (!seenIds.has(row.id)) {
          seenIds.add(row.id);
          mergedRows.push(row);
        }
      }
    }
  }

  const tickets = mergedRows.map((row) => slimTicketForWorkspace(ticketFromRow(row)));
  return { tickets, truncated };
}

/**
 * Changes since `since` for a client that already holds a workspace slice:
 * `tickets` = rows in the caller's slice changed since then (same filters as a full load),
 * `removedIds` = rows that changed or were deleted since then but are no longer in the slice
 * (moved to another team, archived, aged out). `serverTime` is the next `since` to send.
 */
export async function listWorkItemsDelta(
  db: Queryable,
  opts: Parameters<typeof listWorkItemsForWorkspace>[1] & { updatedSince: Date },
): Promise<{ tickets: Ticket[]; removedIds: string[]; truncated: boolean; serverTime: string }> {
  const now = await db.query<{ now: string }>(`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now`);
  const serverTime = now[0]?.now ?? new Date().toISOString();
  const { tickets, truncated } = await listWorkItemsForWorkspace(db, opts);
  const touched = await db.query<{ id: string }>(
    `SELECT id FROM work_items WHERE updated_at > $1::timestamptz OR deleted_at > $1::timestamptz`,
    [opts.updatedSince.toISOString()],
  );
  const kept = new Set(tickets.map((t) => t.id));
  const removedIds = touched.map((r) => r.id).filter((id) => !kept.has(id));
  return { tickets, removedIds, truncated, serverTime };
}

function slimTicketForWorkspace(ticket: Ticket): Ticket {
  if (!ticket.note || ticket.note.length <= 240) {
    return ticket;
  }
  return {
    ...ticket,
    note: `${ticket.note.slice(0, 237)}...`,
  };
}

/** Bangkok calendar day, and the ticket's due day when it is a real date. */
const TODAY_SQL = `(now() AT TIME ZONE 'Asia/Bangkok')::date`;
const DUE_TEXT_SQL = `COALESCE(NULLIF(due_on, ''), first_due_on)`;
const DUE_SQL = `(CASE WHEN ${DUE_TEXT_SQL} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(${DUE_TEXT_SQL}, 10)::date END)`;

/**
 * What needs attention first (ascending), like `attentionOrder` in shared/domain/work-views: open
 * tickets by due date with slips up to 90 days on top, then no due date, then older slips, then
 * closed tickets from the latest.
 */
const ATTENTION_SQL = `(CASE
    WHEN closed THEN 3000000 + COALESCE(${TODAY_SQL} - closed_on, 900000)
    WHEN ${DUE_SQL} IS NULL THEN 1000000
    WHEN ${DUE_SQL} < ${TODAY_SQL} - ${STALE_OVERDUE_DAYS} THEN 2000000 + (${TODAY_SQL} - ${DUE_SQL})
    ELSE ${DUE_SQL} - ${TODAY_SQL}
  END)`;

const SORT_SQL: Record<string, string> = {
  attention: ATTENTION_SQL,
  id: 'id',
  assigneeId: 'assignee_id',
  closed: 'closed',
  closedOn: 'closed_on',
  updatedAt: 'updated_at',
  // Generated columns from migration 023 (kept in step with `data` by Postgres).
  track: 'track',
  title: 'title',
  module: 'module',
  estimateMd: 'estimate_md',
  actualMd: 'actual_md',
  dueOn: 'due_on',
  firstDueOn: 'first_due_on',
  workflowStatus: 'workflow_status',
  opProject: 'op_project',
  opType: 'op_type',
  project: `COALESCE(op_project, module)`,
};

export interface WorkItemPageQuery {
  q?: string;
  statusScope?: 'unclosed' | 'closed' | 'all';
  assigneeId?: string;
  /** When set, restrict to these assignees (team / workspace scope). null = no scope. */
  assigneeIds?: readonly string[] | null;
  /**
   * With a team scope in `assigneeIds`: also return tickets nobody in the roster owns whose track
   * belongs to the team, the way the work hub counts a team's tickets. `knownAssigneeIds` null =
   * only tickets with an empty assignee; a list = also tickets assigned to someone outside it.
   */
  unowned?: { tracks: readonly string[]; knownAssigneeIds: readonly string[] | null } | null;
  /**
   * OPENPROJECT_TEAM_STAGING=rd: same rule as the workspace slice (listWorkItemsForWorkspace mode 'rd') —
   * RD-track tickets, or tickets assigned to one of these active people or to a former member of a team in use. null/undefined = no staging.
   */
  rdStagingPeopleIds?: readonly string[] | null;
  project?: string;
  opType?: string;
  priority?: string;
  fromDate?: string;
  toDate?: string;
  track?: string;
  sort?: string;
  dir?: ListSortDir;
  limit: number;
  offset: number;
  maxLimit?: number;
  filters?: readonly ListFilterPredicate[];
}

/** Columns a list can filter on (grid column menus send these field names). */
const FILTER_SQL: Readonly<Record<string, string>> = {
  workflowStatus: 'workflow_status',
  project: 'COALESCE(op_project, module)',
  opProject: 'COALESCE(op_project, module)',
  assigneeId: 'assignee_id',
  id: 'id',
  track: 'track',
  title: 'title',
  module: 'module',
  opType: 'op_type',
  type: 'op_type',
  /** What the lists show as the ticket type: the myProject type, else the scorecard type. */
  displayType: "COALESCE(NULLIF(op_type, ''), data->>'type')",
  size: "data->>'size'",
};

export function filterSqlFor(field: string): string | null {
  return Object.prototype.hasOwnProperty.call(FILTER_SQL, field) ? FILTER_SQL[field] : null;
}

function filterClause(pred: ListFilterPredicate, params: unknown[]): string | null {
  const expr = filterSqlFor(pred.field);
  if (!expr) return null;
  const p = params.length + 1;
  switch (pred.operator) {
    case 'equal':
      if (pred.value === null) return `(${expr} IS NULL OR ${expr} = '')`;
      params.push(String(pred.value));
      return `LOWER(COALESCE(${expr},'')) = LOWER($${p})`;
    case 'notequal':
      if (pred.value === null) return `(${expr} IS NOT NULL AND ${expr} <> '')`;
      params.push(String(pred.value));
      return `LOWER(COALESCE(${expr},'')) <> LOWER($${p})`;
    case 'contains':
      params.push(`%${String(pred.value ?? '')}%`);
      return `COALESCE(${expr},'') ILIKE $${p}`;
    case 'startswith':
      params.push(`${String(pred.value ?? '')}%`);
      return `COALESCE(${expr},'') ILIKE $${p}`;
    case 'endswith':
      params.push(`%${String(pred.value ?? '')}`);
      return `COALESCE(${expr},'') ILIKE $${p}`;
    case 'greaterthan':
      params.push(pred.value);
      return `${expr} > $${p}::text`;
    case 'greaterthanorequal':
      params.push(pred.value);
      return `${expr} >= $${p}::text`;
    case 'lessthan':
      params.push(pred.value);
      return `${expr} < $${p}::text`;
    case 'lessthanorequal':
      params.push(pred.value);
      return `${expr} <= $${p}::text`;
    default:
      return null;
  }
}

/**
 * Column filters: several `equal` values on one field are the ticked boxes of one column menu, so
 * they match any of them (OR). Every other predicate, and different fields, must all hold (AND).
 */
function pushFilterClauses(
  filters: readonly ListFilterPredicate[],
  params: unknown[],
  clauses: string[],
): void {
  const byField = new Map<string, ListFilterPredicate[]>();
  for (const pred of filters) {
    if (!filterSqlFor(pred.field)) continue;
    byField.set(pred.field, [...(byField.get(pred.field) ?? []), pred]);
  }
  for (const preds of byField.values()) {
    const anyOf = preds
      .filter((p) => p.operator === 'equal')
      .map((p) => filterClause(p, params))
      .filter((c): c is string => !!c);
    if (anyOf.length === 1) clauses.push(anyOf[0]);
    else if (anyOf.length > 1) clauses.push(`(${anyOf.join(' OR ')})`);
    for (const pred of preds) {
      if (pred.operator === 'equal') continue;
      const clause = filterClause(pred, params);
      if (clause) clauses.push(clause);
    }
  }
}

export function buildWorkItemWhere(query: WorkItemPageQuery): { whereSql: string; params: unknown[] } {
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (query.statusScope === 'unclosed') {
    clauses.push('closed = false');
  } else if (query.statusScope === 'closed') {
    clauses.push('closed = true');
  }

  if (query.assigneeId) {
    params.push(query.assigneeId);
    clauses.push(`assignee_id = $${params.length}`);
  } else if (query.assigneeIds != null) {
    if (query.assigneeIds.length === 0) {
      clauses.push('FALSE');
    } else {
      params.push(query.assigneeIds);
      clauses.push(`assignee_id = ANY($${params.length}::text[])`);
    }
    const unowned = query.unowned;
    if (unowned && unowned.tracks.length > 0) {
      const owned = clauses.pop();
      params.push(unowned.tracks);
      const trackParam = params.length;
      let nobody = `COALESCE(assignee_id, '') = ''`;
      if (unowned.knownAssigneeIds) {
        params.push(unowned.knownAssigneeIds);
        nobody = `(${nobody} OR NOT (assignee_id = ANY($${params.length}::text[])))`;
      }
      clauses.push(`(${owned} OR (track = ANY($${trackParam}::text[]) AND ${nobody}))`);
    }
  }

  if (query.rdStagingPeopleIds != null) {
    params.push(query.rdStagingPeopleIds);
    clauses.push(
      `(track = 'RD' OR (assignee_id <> '' AND assignee_id = ANY($${params.length}::text[])) OR assignee_id IN (${FORMER_MEMBERS_SQL}))`,
    );
  }

  if (query.project) {
    const projectKeys = query.project
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (projectKeys.length === 1) {
      params.push(projectKeys[0]);
      clauses.push(
        `(op_project = $${params.length} OR module = $${params.length} OR id = $${params.length})`,
      );
    } else if (projectKeys.length > 1) {
      params.push(projectKeys);
      clauses.push(
        `(op_project = ANY($${params.length}::text[]) OR module = ANY($${params.length}::text[]) OR id = ANY($${params.length}::text[]))`,
      );
    }
  }

  if (query.opType) {
    const typeKeys = query.opType
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (typeKeys.length === 1) {
      params.push(typeKeys[0]);
      clauses.push(`(op_type = $${params.length} OR data->>'type' = $${params.length})`);
    } else if (typeKeys.length > 1) {
      params.push(typeKeys);
      clauses.push(`(op_type = ANY($${params.length}::text[]) OR data->>'type' = ANY($${params.length}::text[]))`);
    }
  }

  if (query.priority) {
    const priKeys = query.priority
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (priKeys.length === 1) {
      params.push(priKeys[0]);
      clauses.push(`LOWER(COALESCE(data->>'priority', '')) = $${params.length}`);
    } else if (priKeys.length > 1) {
      params.push(priKeys);
      clauses.push(`LOWER(COALESCE(data->>'priority', '')) = ANY($${params.length}::text[])`);
    }
  }

  if (query.fromDate) {
    params.push(query.fromDate);
    clauses.push(`COALESCE(closed_on::text, due_on, first_due_on, to_char(updated_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD')) >= $${params.length}`);
  }

  if (query.toDate) {
    params.push(query.toDate);
    clauses.push(`COALESCE(closed_on::text, due_on, first_due_on, to_char(updated_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD')) <= $${params.length}`);
  }

  if (query.track && query.track !== 'All') {
    params.push(query.track);
    clauses.push(`track = $${params.length}`);
  }

  if (query.q) {
    params.push(`%${query.q}%`);
    const p = params.length;
    // Match GIN trigram index work_items_search_col_trgm_idx expression directly
    clauses.push(
      `((id || ' ' || COALESCE(title, '') || ' ' || COALESCE(module, '')) ILIKE $${p} OR assignee_id ILIKE $${p}
        OR assignee_id IN (SELECT id FROM people WHERE nickname ILIKE $${p} OR full_name ILIKE $${p}))`,
    );
  }

  pushFilterClauses(query.filters ?? [], params, clauses);

  return {
    whereSql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

export async function queryWorkItemsPage(
  db: Queryable,
  query: WorkItemPageQuery,
): Promise<{ items: Ticket[]; total: number; unclosedCount: number; closedCount: number }> {
  const { whereSql, params } = buildWorkItemWhere(query);
  const sortExpr = SORT_SQL[query.sort || ''] ?? 'id';
  const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
  const cap = Math.max(1, Math.min(50_000, query.maxLimit ?? 100));
  const limit = Math.max(1, Math.min(cap, query.limit || 25));
  const offset = Math.max(0, query.offset || 0);

  const countParams = [...params];
  const countSql = `SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE closed = false)::int AS unclosed,
      COUNT(*) FILTER (WHERE closed = true)::int AS closed
    FROM work_items ${whereSql}`;
  const counts = await db.query<{ total: number; unclosed: number; closed: number }>(
    countSql,
    countParams,
  );
  const total = Number(counts[0]?.total ?? 0);
  const unclosedCount = Number(counts[0]?.unclosed ?? 0);
  const closedCount = Number(counts[0]?.closed ?? 0);

  const pageParams = [...params, limit, offset];
  const pageSql = `SELECT * FROM work_items ${whereSql}
    ORDER BY ${sortExpr} ${dir} NULLS LAST, id ASC
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
  const rows = await db.query<WorkItemRow>(pageSql, pageParams);
  return {
    items: rows.map(ticketFromRow),
    total,
    unclosedCount,
    closedCount,
  };
}

/**
 * Values a column filter menu can offer: the distinct values of `field` in the caller's slice,
 * under every other filter (a column's own ticks must not hide its other choices).
 */
export async function queryWorkItemFilterValues(
  db: Queryable,
  query: WorkItemPageQuery,
  field: string,
  limit = 300,
): Promise<string[]> {
  const expr = filterSqlFor(field);
  if (!expr) return [];
  const { whereSql, params } = buildWorkItemWhere({
    ...query,
    filters: (query.filters ?? []).filter((p) => p.field !== field),
  });
  const notBlank = `COALESCE(${expr},'') <> ''`;
  params.push(Math.max(1, Math.min(1000, limit)));
  const rows = await db.query<{ value: string }>(
    `SELECT DISTINCT ${expr} AS value FROM work_items
     ${whereSql ? `${whereSql} AND ${notBlank}` : `WHERE ${notBlank}`}
     ORDER BY 1 LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => String(r.value));
}

/** Lightweight local search — matches work_items_search_col_trgm_idx GIN trigram index */
export async function searchWorkItemsLocal(
  db: Queryable,
  q: string,
  limit = 20,
): Promise<Ticket[]> {
  const needle = `%${q.trim()}%`;
  if (!q.trim()) return [];
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items
     WHERE (id || ' ' || COALESCE(title, '') || ' ' || COALESCE(module, '')) ILIKE $1
     ORDER BY closed ASC, updated_at DESC NULLS LAST
     LIMIT $2`,
    [needle, limit],
  );
  return rows.map(ticketFromRow);
}

export async function listOpenWorkItemsByAssignee(db: Queryable, assigneeId: string): Promise<Ticket[]> {
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items WHERE assignee_id = $1 AND closed = false ORDER BY id`,
    [assigneeId],
  );
  return rows.map(ticketFromRow);
}

export async function getWorkItem(db: Queryable, id: string): Promise<Ticket | null> {
  const rows = await db.query<WorkItemRow>('SELECT * FROM work_items WHERE id = $1', [id]);
  return rows[0] ? ticketFromRow(rows[0]) : null;
}

/** Open tickets this person holds in myProject while somebody else does the work, those ready to check first. */
export async function listHeldWorkItems(
  db: Queryable,
  personId: string,
  opts: { inactiveProjectKeys?: readonly string[]; limit: number },
): Promise<{ total: number; tickets: Ticket[] }> {
  const rows = await db.query<WorkItemRow & { total: string }>(
    `SELECT *, count(*) OVER () AS total FROM work_items
      WHERE deleted_at IS NULL
        AND closed = false
        AND data->>'currentAssigneeId' = $1
        AND assignee_id <> $1
        AND NOT (COALESCE(op_project,'') = ANY($2::text[]))
      ORDER BY (workflow_status IN ('Code Review','Ready for QA','In QA')) DESC, NULLIF(due_on,'') ASC NULLS LAST, op_id DESC
      LIMIT $3`,
    [personId, opts.inactiveProjectKeys ?? [], opts.limit],
  );
  return { total: Number(rows[0]?.total ?? 0), tickets: rows.map(ticketFromRow) };
}

/** The urgent tickets that interrupted this one (`by`) and the work this one interrupted (`of`), as far as stored. */
export async function listInterruptLinks(db: Queryable, ticket: Ticket): Promise<{ by: Ticket[]; of: Ticket[] }> {
  const ids = ticket.interruptedBy ?? [];
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items
     WHERE deleted_at IS NULL AND (id = ANY($1::text[]) OR data->'interruptedBy' ? $2)
     ORDER BY op_id DESC`,
    [ids, ticket.id],
  );
  const tickets = rows.map(ticketFromRow);
  return {
    by: tickets.filter((t) => ids.includes(t.id)),
    of: tickets.filter((t) => t.interruptedBy?.includes(ticket.id)),
  };
}

export async function getWorkItemByOpId(
  db: Queryable,
  opId: number,
  options: { forUpdate?: boolean } = {},
): Promise<Ticket | null> {
  const rows = await db.query<WorkItemRow>(
    `SELECT * FROM work_items WHERE op_id = $1${options.forUpdate ? ' FOR UPDATE' : ''}`,
    [opId],
  );
  return rows[0] ? ticketFromRow(rows[0]) : null;
}

export async function upsertWorkItem(db: Queryable, input: Ticket, syncedAt: Date | null = null): Promise<Ticket> {
  // Every write path (board, edit, myProject sync) lifts a pause once the ticket is delivered onward.
  const ticket = autoResumeOnDelivery(input, todayInBangkok());
  const source = ticket.source ?? 'local';
  const rows = await db.query<WorkItemRow>(
    `INSERT INTO work_items (id, source, op_id, assignee_id, closed, closed_on, data, synced_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, now())
     ON CONFLICT (id) DO UPDATE SET
       source = EXCLUDED.source,
       op_id = EXCLUDED.op_id,
       assignee_id = EXCLUDED.assignee_id,
       closed = EXCLUDED.closed,
       closed_on = EXCLUDED.closed_on,
       data = EXCLUDED.data,
       synced_at = COALESCE(EXCLUDED.synced_at, work_items.synced_at),
       updated_at = now()
     RETURNING *`,
    [
      ticket.id,
      source,
      ticket.opId ?? null,
      ticket.assigneeId,
      ticket.closed,
      ticket.closedOn,
      JSON.stringify(ticket),
      syncedAt,
    ],
  );
  if (!rows[0]) {
    throw new Error(`failed to upsert work item ${ticket.id}`);
  }
  return ticketFromRow(rows[0]);
}

export async function insertWorkItems(db: Queryable, tickets: readonly Ticket[]): Promise<string[]> {
  if (tickets.length === 0) return [];
  const added: string[] = [];
  const chunkSize = 200;
  for (let i = 0; i < tickets.length; i += chunkSize) {
    const chunk = tickets.slice(i, i + chunkSize);
    const values: string[] = [];
    const params: unknown[] = [];
    chunk.forEach((ticket, idx) => {
      const base = idx * 7;
      values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}::jsonb, NULL, now())`);
      params.push(
        ticket.id,
        ticket.source ?? 'local',
        ticket.opId ?? null,
        ticket.assigneeId,
        ticket.closed,
        ticket.closedOn,
        JSON.stringify(ticket),
      );
    });
    const rows = await db.query<{ id: string }>(
      `INSERT INTO work_items (id, source, op_id, assignee_id, closed, closed_on, data, synced_at, updated_at)
       VALUES ${values.join(', ')}
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      params,
    );
    for (const r of rows) {
      added.push(r.id);
    }
  }
  return added;
}

export async function nextLocalTicketId(db: Queryable): Promise<string> {
  const rows = await db.query<{ n: string }>(`SELECT nextval('local_ticket_seq')::text AS n`);
  const next = Number(rows[0]?.n ?? 1);
  return `T-${String(next).padStart(3, '0')}`;
}

export async function markStaleSyncRunsFailed(
  db: Queryable,
  olderThanMinutes = 30,
): Promise<number> {
  const rows = await db.query<{ id: string }>(
    `UPDATE sync_runs
     SET status = 'failed',
         finished_at = now(),
         errors = COALESCE(errors, '[]'::jsonb) || '["aborted: server restarted before sync finished"]'::jsonb
     WHERE status = 'running'
       AND started_at < now() - ($1::integer * interval '1 minute')
     RETURNING id::text`,
    [Math.max(1, Math.floor(olderThanMinutes))],
  );
  return rows.length;
}

export async function startSyncRun(
  db: Queryable,
  input: {
    connection: string;
    trigger: 'manual' | 'schedule';
    startedBy: string | null;
    since: Date | null;
  },
): Promise<number> {
  const rows = await db.query<{ id: string }>(
    `INSERT INTO sync_runs (connection, trigger, started_by, since, status)
     VALUES ($1, $2, $3, $4, 'running')
     RETURNING id::text`,
    [input.connection, input.trigger, input.startedBy, input.since],
  );
  return Number(rows[0]!.id);
}

export async function finishSyncRun(
  db: Queryable,
  id: number,
  result: {
    status: 'success' | 'failed';
    added: number;
    updated: number;
    unchanged: number;
    skipped?: number;
    errors: unknown[];
  },
): Promise<void> {
  await db.query(
    `UPDATE sync_runs
     SET finished_at = now(), status = $2, added = $3, updated = $4, unchanged = $5, errors = $6::jsonb, skipped = $7
     WHERE id = $1`,
    [id, result.status, result.added, result.updated, result.unchanged, JSON.stringify(result.errors), result.skipped ?? 0],
  );
}

export async function lastSuccessfulSync(db: Queryable, connection: string): Promise<SyncRunRow | null> {
  const rows = await db.query<SyncRunRow>(
    `SELECT * FROM sync_runs
     WHERE connection = $1 AND status = 'success'
     ORDER BY finished_at DESC NULLS LAST
     LIMIT 1`,
    [connection],
  );
  return rows[0] ?? null;
}

export async function listSyncRuns(db: Queryable, connection: string, limit = 20): Promise<SyncRunRow[]> {
  return db.query<SyncRunRow>(
    `SELECT * FROM sync_runs WHERE connection = $1 ORDER BY started_at DESC LIMIT $2`,
    [connection, limit],
  );
}
