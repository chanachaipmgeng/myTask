import {
  AccessRole,
  TicketType,
  Track,
  WorkflowStatus,
} from '../../../shared/domain/models';
import {
  MasterGroup,
  MasterPriority,
  MasterRegistrySnapshot,
  MasterRole,
  MasterRolePermission,
  MasterSource,
  MasterStatus,
  MasterType,
  extractRoleCode,
  inferBaseAccessFromOpRole,
  inferDefaultTrackFromOpTypeName,
  inferPriorityRank,
  inferStatusSemantics,
  inferTeamIdFromOpGroupName,
  resolveEffectiveMasterRolePermissions,
  slugifyMasterId,
} from '../../../shared/domain/master-registry';
import { Db, Queryable } from '../db/db.service';
import {
  OpEnumeration,
  OpGroup,
  OpRole,
  OpStatus,
  OpType,
} from '../integrations/openproject/openproject.client';
import { inferTicketTypeFromOpName, OpenProjectMapping } from '../integrations/openproject/openproject.mapper';
import { getRbacMatrix } from './rbac.repo';

interface GroupRow {
  id: string;
  op_group_id: number | null;
  name: string;
  description: string;
  team_id: string | null;
  active: boolean;
  sort_order: number;
  source: string;
  updated_at: Date | string;
}

interface GroupMemberRow {
  group_id: string;
  person_id: string;
}

interface TypeRow {
  id: string;
  op_type_id: number | null;
  name: string;
  color: string | null;
  is_milestone: boolean;
  scoring_category: string;
  default_track: string | null;
  active: boolean;
  sort_order: number;
  source: string;
  updated_at: Date | string;
}

interface StatusRow {
  id: string;
  op_status_id: number | null;
  name: string;
  color: string | null;
  is_closed: boolean;
  stage_bucket: string;
  is_fair_cutoff: boolean;
  is_reopen_trigger: boolean;
  active: boolean;
  sort_order: number;
  source: string;
  updated_at: Date | string;
}

interface PriorityRow {
  id: string;
  op_priority_id: number | null;
  name: string;
  color: string | null;
  rank_order: number;
  is_default: boolean;
  active: boolean;
  source: string;
  updated_at: Date | string;
}

interface RoleRow {
  id: string;
  op_role_id: number | null;
  name: string;
  code: string | null;
  base_access: string;
  description: string;
  active: boolean;
  sort_order: number;
  source: string;
  override_count?: number | string;
  updated_at: Date | string;
}

interface RolePermissionRow {
  role_id: string;
  module_key: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_approve: boolean;
  can_sync: boolean;
  can_export: boolean;
  updated_at: Date | string;
  updated_by: string | null;
}

function isoString(raw: Date | string | null | undefined): string | undefined {
  if (!raw) return undefined;
  return raw instanceof Date ? raw.toISOString() : String(raw);
}

export async function getMasterRegistrySnapshot(
  db: Queryable,
  opts?: { activeOnly?: boolean },
): Promise<MasterRegistrySnapshot> {
  const activeOnly = Boolean(opts?.activeOnly);
  const activeWhere = activeOnly ? 'WHERE active = true' : '';
  try {
    const [groupRows, memberRows, typeRows, statusRows, priorityRows, roleRows] = await Promise.all([
      db.query<GroupRow>(
        `SELECT * FROM master_groups ${activeWhere} ORDER BY sort_order ASC, name ASC`,
      ),
      db.query<GroupMemberRow>(
        `SELECT group_id, person_id FROM master_group_members ORDER BY group_id, person_id`,
      ),
      db.query<TypeRow>(
        `SELECT * FROM master_types ${activeWhere} ORDER BY sort_order ASC, name ASC`,
      ),
      db.query<StatusRow>(
        `SELECT * FROM master_statuses ${activeWhere} ORDER BY sort_order ASC, name ASC`,
      ),
      db.query<PriorityRow>(
        `SELECT * FROM master_priorities ${activeWhere} ORDER BY rank_order ASC, name ASC`,
      ),
      db.query<RoleRow>(
        `SELECT r.*, COALESCE(p.cnt, 0) AS override_count
         FROM master_roles r
         LEFT JOIN (
           SELECT role_id, COUNT(*)::int AS cnt FROM master_role_permissions GROUP BY role_id
         ) p ON p.role_id = r.id
         ${activeOnly ? 'WHERE r.active = true' : ''}
         ORDER BY r.sort_order ASC, r.code ASC NULLS LAST, r.name ASC`,
      ),
    ]);

    const membersByGroup = new Map<string, string[]>();
    for (const m of memberRows) {
      const list = membersByGroup.get(m.group_id);
      if (list) list.push(m.person_id);
      else membersByGroup.set(m.group_id, [m.person_id]);
    }

    const groups: MasterGroup[] = groupRows.map((r) => {
      const memberIds = membersByGroup.get(r.id) ?? [];
      return {
        id: r.id,
        opGroupId: r.op_group_id ?? null,
        name: r.name,
        description: r.description ?? '',
        teamId: r.team_id ?? null,
        active: Boolean(r.active),
        sortOrder: Number(r.sort_order ?? 100),
        source: (r.source === 'openproject' ? 'openproject' : 'local') as MasterSource,
        memberIds,
        memberCount: memberIds.length,
        updatedAt: isoString(r.updated_at),
      };
    });

    const types: MasterType[] = typeRows.map((r) => ({
      id: r.id,
      opTypeId: r.op_type_id ?? null,
      name: r.name,
      color: r.color ?? null,
      isMilestone: Boolean(r.is_milestone),
      scoringCategory: r.scoring_category as TicketType,
      defaultTrack: (r.default_track ?? null) as Track | null,
      active: Boolean(r.active),
      sortOrder: Number(r.sort_order ?? 100),
      source: (r.source === 'openproject' ? 'openproject' : 'local') as MasterSource,
      updatedAt: isoString(r.updated_at),
    }));

    const statuses: MasterStatus[] = statusRows.map((r) => ({
      id: r.id,
      opStatusId: r.op_status_id ?? null,
      name: r.name,
      color: r.color ?? null,
      isClosed: Boolean(r.is_closed),
      stageBucket: r.stage_bucket as WorkflowStatus,
      isFairCutoff: Boolean(r.is_fair_cutoff),
      isReopenTrigger: Boolean(r.is_reopen_trigger),
      active: Boolean(r.active),
      sortOrder: Number(r.sort_order ?? 100),
      source: (r.source === 'openproject' ? 'openproject' : 'local') as MasterSource,
      updatedAt: isoString(r.updated_at),
    }));

    const priorities: MasterPriority[] = priorityRows.map((r) => ({
      id: r.id,
      opPriorityId: r.op_priority_id ?? null,
      name: r.name,
      color: r.color ?? null,
      rankOrder: Number(r.rank_order ?? 100),
      isDefault: Boolean(r.is_default),
      active: Boolean(r.active),
      source: (r.source === 'openproject' ? 'openproject' : 'local') as MasterSource,
      updatedAt: isoString(r.updated_at),
    }));

    const roles: MasterRole[] = roleRows.map((r) => ({
      id: r.id,
      opRoleId: r.op_role_id ?? null,
      name: r.name,
      code: r.code ?? null,
      baseAccess: r.base_access as AccessRole,
      description: r.description ?? '',
      active: Boolean(r.active),
      sortOrder: Number(r.sort_order ?? 100),
      source: (r.source === 'openproject' ? 'openproject' : 'local') as MasterSource,
      overrideCount: Number(r.override_count ?? 0),
      updatedAt: isoString(r.updated_at),
    }));

    return { groups, types, statuses, priorities, roles };
  } catch {
    return { groups: [], types: [], statuses: [], priorities: [], roles: [] };
  }
}

export async function upsertMasterGroup(
  db: Queryable,
  input: {
    id?: string;
    opGroupId?: number | null;
    name: string;
    description?: string;
    teamId?: string | null;
    active?: boolean;
    sortOrder?: number;
    source?: MasterSource;
  },
): Promise<MasterGroup> {
  const id = input.id?.trim() || slugifyMasterId('grp', input.name, input.opGroupId);
  const rows = await db.query<GroupRow>(
    `INSERT INTO master_groups (id, op_group_id, name, description, team_id, active, sort_order, source, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       team_id = EXCLUDED.team_id,
       active = EXCLUDED.active,
       sort_order = EXCLUDED.sort_order,
       updated_at = now()
     RETURNING *`,
    [
      id,
      input.opGroupId ?? null,
      input.name.trim(),
      input.description ?? '',
      input.teamId?.trim() || null,
      input.active ?? true,
      Math.round(Number(input.sortOrder ?? 100) || 100),
      input.source ?? 'local',
    ],
  );
  const members = await db.query<{ person_id: string }>(
    `SELECT person_id FROM master_group_members WHERE group_id = $1 ORDER BY person_id`,
    [id],
  );
  const r = rows[0]!;
  return {
    id: r.id,
    opGroupId: r.op_group_id ?? null,
    name: r.name,
    description: r.description ?? '',
    teamId: r.team_id ?? null,
    active: Boolean(r.active),
    sortOrder: Number(r.sort_order),
    source: r.source as MasterSource,
    memberIds: members.map((m) => m.person_id),
    memberCount: members.length,
    updatedAt: isoString(r.updated_at),
  };
}

export async function setMasterGroupMembers(
  db: Db,
  groupId: string,
  personIds: readonly string[],
): Promise<string[]> {
  const uniqueIds = Array.from(new Set(personIds.map((s) => s.trim()).filter(Boolean)));
  await db.tx(async (tx) => {
    await tx.query(`DELETE FROM master_group_members WHERE group_id = $1`, [groupId]);
    for (const pid of uniqueIds) {
      await tx.query(
        `INSERT INTO master_group_members (group_id, person_id, source)
         SELECT $1, id, 'local' FROM people WHERE id = $2
         ON CONFLICT (group_id, person_id) DO NOTHING`,
        [groupId, pid],
      );
    }
  });
  const rows = await db.query<{ person_id: string }>(
    `SELECT person_id FROM master_group_members WHERE group_id = $1 ORDER BY person_id`,
    [groupId],
  );
  return rows.map((r) => r.person_id);
}

export async function deleteMasterGroup(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(`DELETE FROM master_groups WHERE id = $1 RETURNING id`, [id]);
  return rows.length > 0;
}

export async function upsertMasterType(
  db: Queryable,
  input: {
    id?: string;
    opTypeId?: number | null;
    name: string;
    color?: string | null;
    isMilestone?: boolean;
    scoringCategory: TicketType;
    defaultTrack?: Track | null;
    active?: boolean;
    sortOrder?: number;
    source?: MasterSource;
  },
): Promise<MasterType> {
  const id = input.id?.trim() || slugifyMasterId('type', input.name, input.opTypeId);
  const rows = await db.query<TypeRow>(
    `INSERT INTO master_types (
       id, op_type_id, name, color, is_milestone, scoring_category, default_track, active, sort_order, source, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       color = EXCLUDED.color,
       is_milestone = EXCLUDED.is_milestone,
       scoring_category = EXCLUDED.scoring_category,
       default_track = EXCLUDED.default_track,
       active = EXCLUDED.active,
       sort_order = EXCLUDED.sort_order,
       updated_at = now()
     RETURNING *`,
    [
      id,
      input.opTypeId ?? null,
      input.name.trim(),
      input.color?.trim() || null,
      Boolean(input.isMilestone),
      input.scoringCategory,
      input.defaultTrack ?? null,
      input.active ?? true,
      Math.round(Number(input.sortOrder ?? 100) || 100),
      input.source ?? 'local',
    ],
  );
  const r = rows[0]!;
  return {
    id: r.id,
    opTypeId: r.op_type_id ?? null,
    name: r.name,
    color: r.color ?? null,
    isMilestone: Boolean(r.is_milestone),
    scoringCategory: r.scoring_category as TicketType,
    defaultTrack: (r.default_track ?? null) as Track | null,
    active: Boolean(r.active),
    sortOrder: Number(r.sort_order),
    source: r.source as MasterSource,
    updatedAt: isoString(r.updated_at),
  };
}

export async function deleteMasterType(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(`DELETE FROM master_types WHERE id = $1 RETURNING id`, [id]);
  return rows.length > 0;
}

export async function upsertMasterStatus(
  db: Queryable,
  input: {
    id?: string;
    opStatusId?: number | null;
    name: string;
    color?: string | null;
    isClosed?: boolean;
    stageBucket: WorkflowStatus;
    isFairCutoff?: boolean;
    isReopenTrigger?: boolean;
    active?: boolean;
    sortOrder?: number;
    source?: MasterSource;
  },
): Promise<MasterStatus> {
  const id = input.id?.trim() || slugifyMasterId('st', input.name, input.opStatusId);
  const rows = await db.query<StatusRow>(
    `INSERT INTO master_statuses (
       id, op_status_id, name, color, is_closed, stage_bucket, is_fair_cutoff, is_reopen_trigger, active, sort_order, source, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       color = EXCLUDED.color,
       is_closed = EXCLUDED.is_closed,
       stage_bucket = EXCLUDED.stage_bucket,
       is_fair_cutoff = EXCLUDED.is_fair_cutoff,
       is_reopen_trigger = EXCLUDED.is_reopen_trigger,
       active = EXCLUDED.active,
       sort_order = EXCLUDED.sort_order,
       updated_at = now()
     RETURNING *`,
    [
      id,
      input.opStatusId ?? null,
      input.name.trim(),
      input.color?.trim() || null,
      Boolean(input.isClosed),
      input.stageBucket,
      Boolean(input.isFairCutoff),
      Boolean(input.isReopenTrigger),
      input.active ?? true,
      Math.round(Number(input.sortOrder ?? 100) || 100),
      input.source ?? 'local',
    ],
  );
  const r = rows[0]!;
  return {
    id: r.id,
    opStatusId: r.op_status_id ?? null,
    name: r.name,
    color: r.color ?? null,
    isClosed: Boolean(r.is_closed),
    stageBucket: r.stage_bucket as WorkflowStatus,
    isFairCutoff: Boolean(r.is_fair_cutoff),
    isReopenTrigger: Boolean(r.is_reopen_trigger),
    active: Boolean(r.active),
    sortOrder: Number(r.sort_order),
    source: r.source as MasterSource,
    updatedAt: isoString(r.updated_at),
  };
}

export async function deleteMasterStatus(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(`DELETE FROM master_statuses WHERE id = $1 RETURNING id`, [id]);
  return rows.length > 0;
}

export async function upsertMasterPriority(
  db: Queryable,
  input: {
    id?: string;
    opPriorityId?: number | null;
    name: string;
    color?: string | null;
    rankOrder?: number;
    isDefault?: boolean;
    active?: boolean;
    source?: MasterSource;
  },
): Promise<MasterPriority> {
  const id = input.id?.trim() || slugifyMasterId('pri', input.name, input.opPriorityId);
  const rows = await db.query<PriorityRow>(
    `INSERT INTO master_priorities (id, op_priority_id, name, color, rank_order, is_default, active, source, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       color = EXCLUDED.color,
       rank_order = EXCLUDED.rank_order,
       is_default = EXCLUDED.is_default,
       active = EXCLUDED.active,
       updated_at = now()
     RETURNING *`,
    [
      id,
      input.opPriorityId ?? null,
      input.name.trim(),
      input.color?.trim() || null,
      Math.round(Number(input.rankOrder ?? inferPriorityRank(input.name)) || 50),
      Boolean(input.isDefault),
      input.active ?? true,
      input.source ?? 'local',
    ],
  );
  const r = rows[0]!;
  return {
    id: r.id,
    opPriorityId: r.op_priority_id ?? null,
    name: r.name,
    color: r.color ?? null,
    rankOrder: Number(r.rank_order),
    isDefault: Boolean(r.is_default),
    active: Boolean(r.active),
    source: r.source as MasterSource,
    updatedAt: isoString(r.updated_at),
  };
}

export async function deleteMasterPriority(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(`DELETE FROM master_priorities WHERE id = $1 RETURNING id`, [id]);
  return rows.length > 0;
}

export async function upsertMasterRole(
  db: Queryable,
  input: {
    id?: string;
    opRoleId?: number | null;
    name: string;
    code?: string | null;
    baseAccess: AccessRole;
    description?: string;
    active?: boolean;
    sortOrder?: number;
    source?: MasterSource;
  },
): Promise<MasterRole> {
  const id = input.id?.trim() || slugifyMasterId('role', input.name, input.opRoleId);
  const code = input.code?.trim() || extractRoleCode(input.name);
  const rows = await db.query<RoleRow>(
    `INSERT INTO master_roles (id, op_role_id, name, code, base_access, description, active, sort_order, source, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       code = EXCLUDED.code,
       base_access = EXCLUDED.base_access,
       description = EXCLUDED.description,
       active = EXCLUDED.active,
       sort_order = EXCLUDED.sort_order,
       updated_at = now()
     RETURNING *`,
    [
      id,
      input.opRoleId ?? null,
      input.name.trim(),
      code,
      input.baseAccess,
      input.description ?? '',
      input.active ?? true,
      Math.round(Number(input.sortOrder ?? 100) || 100),
      input.source ?? 'local',
    ],
  );
  const ov = await db.query<{ cnt: number | string }>(
    `SELECT COUNT(*)::int AS cnt FROM master_role_permissions WHERE role_id = $1`,
    [id],
  );
  const r = rows[0]!;
  return {
    id: r.id,
    opRoleId: r.op_role_id ?? null,
    name: r.name,
    code: r.code ?? null,
    baseAccess: r.base_access as AccessRole,
    description: r.description ?? '',
    active: Boolean(r.active),
    sortOrder: Number(r.sort_order),
    source: r.source as MasterSource,
    overrideCount: Number(ov[0]?.cnt ?? 0),
    updatedAt: isoString(r.updated_at),
  };
}

export async function deleteMasterRole(db: Queryable, id: string): Promise<boolean> {
  const rows = await db.query<{ id: string }>(`DELETE FROM master_roles WHERE id = $1 RETURNING id`, [id]);
  return rows.length > 0;
}

export async function getMasterRolePermissions(
  db: Queryable,
  roleId: string,
): Promise<{ role: MasterRole | null; permissions: MasterRolePermission[] }> {
  const roleRows = await db.query<RoleRow>(
    `SELECT r.*, COALESCE(p.cnt, 0) AS override_count
     FROM master_roles r
     LEFT JOIN (SELECT role_id, COUNT(*)::int AS cnt FROM master_role_permissions GROUP BY role_id) p ON p.role_id = r.id
     WHERE r.id = $1`,
    [roleId],
  );
  if (!roleRows[0]) return { role: null, permissions: [] };
  const r = roleRows[0];
  const role: MasterRole = {
    id: r.id,
    opRoleId: r.op_role_id ?? null,
    name: r.name,
    code: r.code ?? null,
    baseAccess: r.base_access as AccessRole,
    description: r.description ?? '',
    active: Boolean(r.active),
    sortOrder: Number(r.sort_order),
    source: r.source as MasterSource,
    overrideCount: Number(r.override_count ?? 0),
    updatedAt: isoString(r.updated_at),
  };
  const [overrideRows, baseMatrix] = await Promise.all([
    db.query<RolePermissionRow>(`SELECT * FROM master_role_permissions WHERE role_id = $1`, [roleId]),
    getRbacMatrix(db),
  ]);
  const overrides: MasterRolePermission[] = overrideRows.map((row) => ({
    roleId: row.role_id,
    moduleKey: row.module_key,
    canView: Boolean(row.can_view),
    canCreate: Boolean(row.can_create),
    canEdit: Boolean(row.can_edit),
    canDelete: Boolean(row.can_delete),
    canApprove: Boolean(row.can_approve),
    canSync: Boolean(row.can_sync),
    canExport: Boolean(row.can_export),
    isOverride: true,
    updatedAt: isoString(row.updated_at),
    updatedBy: row.updated_by ?? null,
  }));
  return {
    role,
    permissions: resolveEffectiveMasterRolePermissions(role, overrides, baseMatrix),
  };
}

export async function saveMasterRolePermissions(
  db: Db,
  roleId: string,
  items: readonly MasterRolePermission[],
  actorId?: string | null,
): Promise<MasterRolePermission[]> {
  await db.tx(async (tx) => {
    for (const item of items) {
      await tx.query(
        `INSERT INTO master_role_permissions (
           role_id, module_key, can_view, can_create, can_edit, can_delete, can_approve, can_sync, can_export, updated_at, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10)
         ON CONFLICT (role_id, module_key) DO UPDATE SET
           can_view = EXCLUDED.can_view,
           can_create = EXCLUDED.can_create,
           can_edit = EXCLUDED.can_edit,
           can_delete = EXCLUDED.can_delete,
           can_approve = EXCLUDED.can_approve,
           can_sync = EXCLUDED.can_sync,
           can_export = EXCLUDED.can_export,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by`,
        [
          roleId,
          item.moduleKey,
          Boolean(item.canView),
          Boolean(item.canCreate),
          Boolean(item.canEdit),
          Boolean(item.canDelete),
          Boolean(item.canApprove),
          Boolean(item.canSync),
          Boolean(item.canExport),
          actorId ?? null,
        ],
      );
    }
  });
  const updated = await getMasterRolePermissions(db, roleId);
  return updated.permissions;
}

export async function resetMasterRolePermissions(db: Queryable, roleId: string): Promise<void> {
  await db.query(`DELETE FROM master_role_permissions WHERE role_id = $1`, [roleId]);
}

export async function getAllMasterRolePermissionOverrides(
  db: Queryable,
): Promise<MasterRolePermission[]> {
  try {
    const rows = await db.query<RolePermissionRow>(`SELECT * FROM master_role_permissions`);
    return rows.map((row) => ({
      roleId: row.role_id,
      moduleKey: row.module_key,
      canView: Boolean(row.can_view),
      canCreate: Boolean(row.can_create),
      canEdit: Boolean(row.can_edit),
      canDelete: Boolean(row.can_delete),
      canApprove: Boolean(row.can_approve),
      canSync: Boolean(row.can_sync),
      canExport: Boolean(row.can_export),
      isOverride: true,
      updatedAt: isoString(row.updated_at),
      updatedBy: row.updated_by ?? null,
    }));
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === '42P01') return [];
    throw err;
  }
}

/** Active groups with their active members, for the "follow a myProject group" filter. */
export async function listTrackingGroupRows(
  db: Queryable,
): Promise<{ id: string; name: string; personIds: string[] }[]> {
  const rows = await db.query<{ id: string; name: string; person_ids: string[] | null }>(
    `SELECT g.id, g.name, array_agg(m.person_id ORDER BY m.person_id) AS person_ids
       FROM master_groups g
       JOIN master_group_members m ON m.group_id = g.id
       JOIN people p ON p.id = m.person_id AND p.active = true
      WHERE g.active = true
      GROUP BY g.id, g.name`,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, personIds: r.person_ids ?? [] }));
}

type MasterTable = 'master_groups' | 'master_types' | 'master_statuses' | 'master_priorities' | 'master_roles';

const MASTER_OP_ID: Record<MasterTable, string> = {
  master_groups: 'op_group_id',
  master_types: 'op_type_id',
  master_statuses: 'op_status_id',
  master_priorities: 'op_priority_id',
  master_roles: 'op_role_id',
};

/** `row` is the stored row the item belongs to, with the name it had until now. */
interface MasterMatch<T> {
  item: T;
  name: string;
  row: { id: string; name: string } | null;
}

/**
 * Pairs myProject items with stored rows: by myProject id, or by name when the row has no id or its id
 * is gone from myProject. Names are unique here but can move between items in myProject ("Delayed"
 * takes over "Waiting for Code Review"), so names about to be used by another row are freed first.
 */
async function matchMasterRows<T extends { id: number; name?: string }>(
  tx: Queryable,
  table: MasterTable,
  label: string,
  items: readonly T[],
): Promise<MasterMatch<T>[]> {
  const opId = MASTER_OP_ID[table];
  const rows = await tx.query<{ id: string; op_id: number | null; name: string }>(
    `SELECT id, ${opId} AS op_id, name FROM ${table} FOR UPDATE`,
  );
  const wanted = new Map<string, { item: T; name: string }>();
  for (const item of items) {
    const name = (item.name ?? `${label} #${item.id}`).trim();
    if (!wanted.has(name.toLowerCase())) wanted.set(name.toLowerCase(), { item, name });
  }
  const opIds = new Set([...wanted.values()].map((w) => w.item.id));
  const byOpId = new Map(rows.filter((r) => r.op_id != null).map((r) => [r.op_id!, r]));
  const byName = new Map(
    rows.filter((r) => r.op_id == null || !opIds.has(r.op_id)).map((r) => [r.name.trim().toLowerCase(), r]),
  );
  const matches = [...wanted.values()].map(({ item, name }) => ({
    item,
    name,
    row: byOpId.get(item.id) ?? byName.get(name.toLowerCase()) ?? null,
  }));
  const ownerOf = new Map(matches.map((m) => [m.name, m.row?.id]));
  for (const row of rows) {
    if (ownerOf.has(row.name) && ownerOf.get(row.name) !== row.id) {
      await tx.query(`UPDATE ${table} SET name = $2 WHERE id = $1`, [row.id, `${row.name} (เดิม ${row.op_id ?? row.id})`]);
    }
  }
  return matches;
}

/**
 * Groups from myProject and their members (people already linked to a myProject user).
 * Smart Merge: keeps the admin's team_id, description and active flag; replaces only the
 * members that came from myProject, so members added here by hand stay.
 */
export async function upsertOpGroupsWithMembers(
  tx: Queryable,
  groups: readonly (Pick<OpGroup, 'id' | 'name'> & { memberPersonIds: string[] })[],
): Promise<number> {
  let members = 0;
  const teamRows = await tx.query<{ id: string }>(`SELECT id FROM teams`);
  const knownTeamIds = teamRows.map((r) => r.id);
  for (const [i, { item: g, name, row }] of (await matchMasterRows(tx, 'master_groups', 'Group', groups)).entries()) {
    const inferredTeamId = inferTeamIdFromOpGroupName(name, knownTeamIds);
    const targetId = row?.id ?? slugifyMasterId('grp', name, g.id);
    if (row) {
      await tx.query(
        `UPDATE master_groups
         SET op_group_id = $2,
             name = $3,
             team_id = COALESCE(team_id, $4),
             updated_at = now()
         WHERE id = $1`,
        [targetId, g.id, name, inferredTeamId],
      );
    } else {
      await tx.query(
        `INSERT INTO master_groups (id, op_group_id, name, team_id, active, sort_order, source, updated_at)
         VALUES ($1, $2, $3, $4, true, $5, 'openproject', now())`,
        [targetId, g.id, name, inferredTeamId, (i + 1) * 10],
      );
    }

    await tx.query(
      `DELETE FROM master_group_members WHERE group_id = $1 AND source = 'openproject'`,
      [targetId],
    );
    for (const pid of g.memberPersonIds) {
      await tx.query(
        `INSERT INTO master_group_members (group_id, person_id, source)
         VALUES ($1, $2, 'openproject')
         ON CONFLICT (group_id, person_id) DO NOTHING`,
        [targetId, pid],
      );
      members += 1;
    }
  }
  return members;
}

export async function syncMasterRegistryFromOpenProject(
  db: Db,
  input: {
    groups: readonly (OpGroup & { memberPersonIds: string[] })[];
    types: readonly OpType[];
    statuses: readonly OpStatus[];
    enumerations: readonly OpEnumeration[];
    roles: readonly OpRole[];
    mapping: OpenProjectMapping;
  },
): Promise<{
  groups: number;
  groupMembers: number;
  types: number;
  statuses: number;
  priorities: number;
  roles: number;
}> {
  let groupMembersCount = 0;
  const priorities = input.enumerations.filter((e) => e._type === 'Priority');

  await db.tx(async (tx) => {
    // 1. Groups & members (Smart Merge: preserve admin team_id/description/active)
    groupMembersCount = await upsertOpGroupsWithMembers(tx, input.groups);

    // 2. Types (Smart Merge: preserve admin scoring_category/default_track/active)
    for (const [i, { item: t, name, row }] of (await matchMasterRows(tx, 'master_types', 'Type', input.types)).entries()) {
      const id = slugifyMasterId('type', name, t.id);
      const scoringCategory = inferTicketTypeFromOpName(name, input.mapping);
      const inferredTrack = inferDefaultTrackFromOpTypeName(name);
      if (row) {
        await tx.query(
          `UPDATE master_types
           SET op_type_id = $2,
               name = $3,
               color = COALESCE($4, color),
               is_milestone = $5,
               default_track = COALESCE(default_track, $6),
               updated_at = now()
           WHERE id = $1`,
          [row.id, t.id, name, t.color ?? null, Boolean(t.isMilestone), inferredTrack],
        );
      } else {
        await tx.query(
          `INSERT INTO master_types (
             id, op_type_id, name, color, is_milestone, scoring_category, default_track, active, sort_order, source, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, 'openproject', now())`,
          [id, t.id, name, t.color ?? null, Boolean(t.isMilestone), scoringCategory, inferredTrack, (i + 1) * 10],
        );
      }
    }

    // 3. Statuses (Smart Merge: preserve admin stage_bucket/fair_cutoff/reopen/active)
    const statusMatches = await matchMasterRows(tx, 'master_statuses', 'Status', input.statuses);
    for (const [i, { item: s, name, row }] of statusMatches.entries()) {
      const id = slugifyMasterId('st', name, s.id);
      const sem = inferStatusSemantics(name, Boolean(s.isClosed), input.mapping.statusMap);
      if (row) {
        if (row.name !== name) {
          // Another name usually means another stage. A stage the admin chose for the old name stays.
          const old = inferStatusSemantics(row.name, false, input.mapping.statusMap);
          await tx.query(
            `UPDATE master_statuses
             SET stage_bucket = $2, is_fair_cutoff = $3, is_reopen_trigger = $4, active = $5
             WHERE id = $1 AND stage_bucket = $6 AND is_fair_cutoff = $7 AND is_reopen_trigger = $8 AND active = $9`,
            [
              row.id,
              ...[sem.stageBucket, sem.isFairCutoff, sem.isReopenTrigger, sem.active],
              ...[old.stageBucket, old.isFairCutoff, old.isReopenTrigger, old.active],
            ],
          );
        }
        await tx.query(
          `UPDATE master_statuses
           SET op_status_id = $2, name = $3, color = COALESCE($4, color), is_closed = $5, updated_at = now()
           WHERE id = $1`,
          [row.id, s.id, name, s.color ?? null, Boolean(s.isClosed)],
        );
      } else {
        await tx.query(
          `INSERT INTO master_statuses (
             id, op_status_id, name, color, is_closed, stage_bucket, is_fair_cutoff, is_reopen_trigger, active, sort_order, source, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'openproject', now())`,
          [
            id,
            s.id,
            name,
            s.color ?? null,
            Boolean(s.isClosed),
            sem.stageBucket,
            sem.isFairCutoff,
            sem.isReopenTrigger,
            sem.active,
            (i + 1) * 10,
          ],
        );
      }
    }

    // 4. Priorities
    for (const { item: p, name, row } of await matchMasterRows(tx, 'master_priorities', 'Priority', priorities)) {
      const id = slugifyMasterId('pri', name, p.id);
      const rank = inferPriorityRank(name);
      const isDefault = name.toLowerCase() === 'normal';
      if (row) {
        await tx.query(
          `UPDATE master_priorities
           SET op_priority_id = $2, name = $3, color = COALESCE($4, color), updated_at = now()
           WHERE id = $1`,
          [row.id, p.id, name, p.color ?? null],
        );
      } else {
        await tx.query(
          `INSERT INTO master_priorities (id, op_priority_id, name, color, rank_order, is_default, active, source, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'openproject', now())`,
          [id, p.id, name, p.color ?? null, rank, isDefault, p.active !== false],
        );
      }
    }

    // 5. Roles (Smart Merge: preserve admin base_access/description/active)
    for (const [i, { item: r, name, row }] of (await matchMasterRows(tx, 'master_roles', 'Role', input.roles)).entries()) {
      const id = slugifyMasterId('role', name, r.id);
      const code = extractRoleCode(name);
      const baseAccess = inferBaseAccessFromOpRole(name);
      if (row) {
        await tx.query(
          `UPDATE master_roles
           SET op_role_id = $2, name = $3, code = COALESCE(code, $4), updated_at = now()
           WHERE id = $1`,
          [row.id, r.id, name, code],
        );
      } else {
        await tx.query(
          `INSERT INTO master_roles (id, op_role_id, name, code, base_access, active, sort_order, source, updated_at)
           VALUES ($1, $2, $3, $4, $5, true, $6, 'openproject', now())`,
          [id, r.id, name, code, baseAccess, (i + 1) * 10],
        );
      }
    }
  });

  return {
    groups: input.groups.length,
    groupMembers: groupMembersCount,
    types: input.types.length,
    statuses: input.statuses.length,
    priorities: priorities.length,
    roles: input.roles.length,
  };
}
