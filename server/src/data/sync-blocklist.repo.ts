import { Queryable } from '../db/db.service';

export interface SyncBlocklistEntry {
  id: number;
  source: string;
  externalId: string;
  entityType: 'ticket' | 'project' | 'mr' | 'branch';
  reason: string | null;
  deletedBy: string | null;
  deletedAt: string;
}

export interface ArchivedTicketRow {
  id: string;
  source: string;
  opId: number | null;
  title: string;
  assigneeId: string;
  assigneeName?: string;
  projectKey: string;
  deletedAt: string;
  deletedBy: string | null;
  reason?: string | null;
}

export async function listSyncBlocklist(
  db: Queryable,
  source?: string,
): Promise<SyncBlocklistEntry[]> {
  const query = source
    ? `SELECT id, source, external_id, entity_type, reason, deleted_by, deleted_at
       FROM sync_blocklist
       WHERE source = $1
       ORDER BY deleted_at DESC`
    : `SELECT id, source, external_id, entity_type, reason, deleted_by, deleted_at
       FROM sync_blocklist
       ORDER BY deleted_at DESC`;
  const params = source ? [source] : [];
  const rows = await db.query<{
    id: number;
    source: string;
    external_id: string;
    entity_type: 'ticket' | 'project' | 'mr' | 'branch';
    reason: string | null;
    deleted_by: string | null;
    deleted_at: Date;
  }>(query, params);

  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    externalId: r.external_id,
    entityType: r.entity_type,
    reason: r.reason,
    deletedBy: r.deleted_by,
    deletedAt: r.deleted_at.toISOString(),
  }));
}

export async function getBlockedExternalIds(
  db: Queryable,
  source: string,
  entityType: string,
): Promise<Set<string>> {
  const rows = await db.query<{ external_id: string }>(
    `SELECT external_id FROM sync_blocklist WHERE source = $1 AND entity_type = $2`,
    [source, entityType],
  );
  return new Set(rows.map((r) => r.external_id));
}

export async function isEntityBlocked(
  db: Queryable,
  source: string,
  entityType: string,
  externalId: string,
): Promise<boolean> {
  const rows = await db.query<{ count: string }>(
    `SELECT COUNT(1) AS count FROM sync_blocklist WHERE source = $1 AND entity_type = $2 AND external_id = $3`,
    [source, entityType, externalId],
  );
  return parseInt(rows[0]?.count ?? '0', 10) > 0;
}

export async function listArchivedWorkItems(db: Queryable): Promise<ArchivedTicketRow[]> {
  const rows = await db.query<{
    id: string;
    source: string;
    op_id: number | null;
    title: string;
    assignee_id: string;
    assignee_name: string | null;
    project_key: string;
    deleted_at: Date;
    deleted_by: string | null;
    reason: string | null;
  }>(
    `SELECT
       w.id,
       w.source,
       w.op_id,
       COALESCE(w.data->>'title', w.id) AS title,
       w.assignee_id,
       p.nickname AS assignee_name,
       COALESCE(NULLIF(w.data->>'opProject', ''), NULLIF(w.data->>'project', ''), '') AS project_key,
       w.deleted_at,
       w.deleted_by,
       b.reason
     FROM work_items w
     LEFT JOIN people p ON p.id = w.assignee_id
     LEFT JOIN sync_blocklist b ON b.source = 'openproject' AND b.entity_type = 'ticket' AND (b.external_id = w.id OR (w.op_id IS NOT NULL AND b.external_id = w.op_id::text))
     WHERE w.deleted_at IS NOT NULL
     ORDER BY w.deleted_at DESC`,
  );

  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    opId: r.op_id,
    title: r.title,
    assigneeId: r.assignee_id,
    assigneeName: r.assignee_name ?? undefined,
    projectKey: r.project_key,
    deletedAt: r.deleted_at.toISOString(),
    deletedBy: r.deleted_by,
    reason: r.reason,
  }));
}

export async function archiveTicket(
  db: Queryable,
  ticketId: string,
  reason: string | null,
  actorId: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const existing = await db.query<{ id: string; source: string; op_id: number | null }>(
    `SELECT id, source, op_id FROM work_items WHERE id = $1`,
    [ticketId],
  );
  if (!existing.length) {
    return { ok: false, message: 'ไม่พบใบงานที่ต้องการเก็บเข้าถังขยะ' };
  }
  const item = existing[0];
  await db.query(
    `UPDATE work_items SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1`,
    [ticketId, actorId],
  );

  // Add to sync_blocklist so OpenProject sync will skip this ticket
  const extId = item.op_id ? String(item.op_id) : item.id;
  await db.query(
    `INSERT INTO sync_blocklist (source, external_id, entity_type, reason, deleted_by, deleted_at)
     VALUES ($1, $2, 'ticket', $3, $4, NOW())
     ON CONFLICT (source, external_id, entity_type)
     DO UPDATE SET reason = EXCLUDED.reason, deleted_by = EXCLUDED.deleted_by, deleted_at = NOW()`,
    [item.source === 'openproject' ? 'openproject' : 'local', extId, reason ?? 'Archived by user', actorId],
  );

  return { ok: true };
}

export async function restoreTicket(
  db: Queryable,
  ticketId: string,
  actorId: string | null,
): Promise<{ ok: boolean; message?: string }> {
  const existing = await db.query<{ id: string; source: string; op_id: number | null }>(
    `SELECT id, source, op_id FROM work_items WHERE id = $1`,
    [ticketId],
  );
  if (!existing.length) {
    return { ok: false, message: 'ไม่พบใบงานที่ต้องการกู้คืน' };
  }
  const item = existing[0];
  await db.query(
    `UPDATE work_items SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW() WHERE id = $1`,
    [ticketId],
  );

  // Remove from sync_blocklist
  const extId = item.op_id ? String(item.op_id) : item.id;
  await db.query(
    `DELETE FROM sync_blocklist
     WHERE entity_type = 'ticket' AND (external_id = $1 OR external_id = $2)`,
    [ticketId, extId],
  );

  return { ok: true };
}

export async function purgeTicket(
  db: Queryable,
  ticketId: string,
  confirmation: string,
  actorId: string | null,
): Promise<{ ok: boolean; message?: string }> {
  if (confirmation.trim() !== 'PURGE') {
    return { ok: false, message: 'กรุณาพิมพ์ "PURGE" เพื่อยืนยันการลบถาวร' };
  }
  const existing = await db.query<{ id: string; source: string; op_id: number | null }>(
    `SELECT id, source, op_id FROM work_items WHERE id = $1`,
    [ticketId],
  );
  if (!existing.length) {
    return { ok: false, message: 'ไม่พบใบงานที่ต้องการลบถาวร' };
  }
  const item = existing[0];

  // Guarantee sync_blocklist has it so that it will NEVER be pulled back by sync
  const extId = item.op_id ? String(item.op_id) : item.id;
  await db.query(
    `INSERT INTO sync_blocklist (source, external_id, entity_type, reason, deleted_by, deleted_at)
     VALUES ($1, $2, 'ticket', 'Hard purged', $3, NOW())
     ON CONFLICT (source, external_id, entity_type)
     DO UPDATE SET reason = 'Hard purged', deleted_by = EXCLUDED.deleted_by, deleted_at = NOW()`,
    [item.source === 'openproject' ? 'openproject' : 'local', extId, actorId],
  );

  // Hard delete from work_items
  await db.query(`DELETE FROM work_items WHERE id = $1`, [ticketId]);

  return { ok: true };
}

export async function archiveProjectBlocklist(
  db: Queryable,
  projectKey: string,
  reason: string | null,
  actorId: string | null,
): Promise<{ ok: boolean; message?: string }> {
  await db.query(
    `INSERT INTO sync_blocklist (source, external_id, entity_type, reason, deleted_by, deleted_at)
     VALUES ('openproject', $1, 'project', $2, $3, NOW())
     ON CONFLICT (source, external_id, entity_type)
     DO UPDATE SET reason = EXCLUDED.reason, deleted_by = EXCLUDED.deleted_by, deleted_at = NOW()`,
    [projectKey, reason ?? 'Archived project', actorId],
  );

  // Soft-delete tickets belonging to this project
  await db.query(
    `UPDATE work_items
     SET deleted_at = NOW(), deleted_by = $2
     WHERE deleted_at IS NULL AND (data->>'opProject' = $1 OR data->>'project' = $1)`,
    [projectKey, actorId],
  );

  return { ok: true };
}

export async function restoreProjectBlocklist(
  db: Queryable,
  projectKey: string,
  actorId: string | null,
): Promise<{ ok: boolean; message?: string }> {
  await db.query(
    `DELETE FROM sync_blocklist
     WHERE source = 'openproject' AND entity_type = 'project' AND external_id = $1`,
    [projectKey],
  );

  // Restore tickets belonging to this project
  await db.query(
    `UPDATE work_items
     SET deleted_at = NULL, deleted_by = NULL, updated_at = NOW()
     WHERE (data->>'opProject' = $1 OR data->>'project' = $1) AND deleted_by = $2`,
    [projectKey, actorId],
  );

  return { ok: true };
}

export async function getSyncSourcesEnabled(
  db: Queryable,
): Promise<{ openproject: boolean; gitlab: boolean }> {
  const rows = await db.query<{ value: { openproject?: boolean; gitlab?: boolean } }>(
    `SELECT value FROM settings WHERE key = 'sync_sources_enabled'`,
  );
  const val = rows[0]?.value;
  return {
    openproject: val?.openproject ?? true,
    gitlab: val?.gitlab ?? true,
  };
}

export async function setSyncSourceEnabled(
  db: Queryable,
  source: 'openproject' | 'gitlab',
  enabled: boolean,
): Promise<{ openproject: boolean; gitlab: boolean }> {
  const current = await getSyncSourcesEnabled(db);
  const updated = { ...current, [source]: enabled };
  await db.query(
    `INSERT INTO settings (key, value)
     VALUES ('sync_sources_enabled', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(updated)],
  );
  return updated;
}
