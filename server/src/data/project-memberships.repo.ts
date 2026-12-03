import { randomUUID } from 'node:crypto';
import {
  EffectivePersonPermissionsSnapshot,
  MasterSource,
  ProjectMembership,
  ProjectMembershipPrincipalType,
  ProjectMembershipRoleRef,
  parseOpPrincipalHref,
  resolveEffectiveUserPermissions,
} from '../../../shared/domain/master-registry';
import { AccessRole } from '../../../shared/domain/models';
import { Db, Queryable } from '../db/db.service';
import { OpMembership } from '../integrations/openproject/openproject.client';
import { idFromHref } from '../integrations/openproject/openproject.mapper';
import {
  getAllMasterRolePermissionOverrides,
  getMasterRegistrySnapshot,
} from './master-registry.repo';
import { getPerson } from './people.repo';
import { getRbacMatrix } from './rbac.repo';

interface MembershipRow {
  id: string;
  op_membership_id: number | null;
  project_id: number;
  project_identifier: string;
  principal_type: string;
  person_id: string | null;
  group_id: string | null;
  op_principal_id: number | null;
  principal_name: string;
  role_ids: string[] | null;
  source: string;
  updated_at: Date | string;
  person_nickname?: string | null;
  person_full_name?: string | null;
  group_name?: string | null;
  group_member_count?: number | string | null;
}

interface RoleRefRow {
  id: string;
  op_role_id: number | null;
  name: string;
  code: string | null;
  base_access: string;
}

function isoString(raw: Date | string | null | undefined): string | undefined {
  if (!raw) return undefined;
  return raw instanceof Date ? raw.toISOString() : String(raw);
}

function normalizeRoleIds(roleIds: readonly string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of roleIds ?? []) {
    const clean = String(r ?? '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export async function listProjectMemberships(
  db: Queryable,
  projectId: number,
): Promise<ProjectMembership[]> {
  try {
    const [rows, roleRows] = await Promise.all([
      db.query<MembershipRow>(
        `SELECT m.*,
                p.nickname AS person_nickname,
                p.full_name AS person_full_name,
                g.name AS group_name,
                COALESCE(gm.cnt, 0) AS group_member_count
         FROM project_memberships m
         LEFT JOIN people p ON p.id = m.person_id
         LEFT JOIN master_groups g ON g.id = m.group_id
         LEFT JOIN (
           SELECT group_id, COUNT(*)::int AS cnt
           FROM master_group_members
           GROUP BY group_id
         ) gm ON gm.group_id = m.group_id
         WHERE m.project_id = $1
         ORDER BY CASE WHEN m.principal_type = 'group' THEN 0 ELSE 1 END,
                  COALESCE(g.name, p.nickname, p.full_name, m.principal_name) ASC`,
        [projectId],
      ),
      db.query<RoleRefRow>(
        `SELECT id, op_role_id, name, code, base_access FROM master_roles`,
      ),
    ]);

    const roleById = new Map<string, ProjectMembershipRoleRef>();
    for (const r of roleRows) {
      roleById.set(r.id, {
        id: r.id,
        name: r.name,
        code: r.code,
        baseAccess: (r.base_access as AccessRole) || 'member',
      });
    }

    return rows.map((row) => {
      const roleIds = normalizeRoleIds(row.role_ids);
      const roles: ProjectMembershipRoleRef[] = roleIds.map(
        (rid) =>
          roleById.get(rid) ?? {
            id: rid,
            name: rid,
            code: null,
            baseAccess: 'member',
          },
      );
      const principalType: ProjectMembershipPrincipalType =
        row.principal_type === 'group' ? 'group' : 'user';
      const resolvedName =
        principalType === 'group'
          ? row.group_name?.trim() || row.principal_name
          : row.person_nickname?.trim() || row.person_full_name?.trim() || row.principal_name;

      return {
        id: row.id,
        opMembershipId: row.op_membership_id,
        projectId: row.project_id,
        projectIdentifier: row.project_identifier,
        principalType,
        personId: row.person_id,
        groupId: row.group_id,
        opPrincipalId: row.op_principal_id,
        principalName: resolvedName || (principalType === 'group' ? 'Group' : 'User'),
        ...(principalType === 'group'
          ? { groupMemberCount: Number(row.group_member_count ?? 0) }
          : {}),
        roleIds,
        roles,
        source: row.source === 'openproject' ? 'openproject' : 'local',
        updatedAt: isoString(row.updated_at),
      };
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === '42P01') {
      return [];
    }
    throw err;
  }
}

export async function upsertProjectMembership(
  db: Db,
  input: {
    id?: string;
    projectId: number;
    projectIdentifier: string;
    principalType: ProjectMembershipPrincipalType;
    personId?: string | null;
    groupId?: string | null;
    roleIds: readonly string[];
    source?: MasterSource;
  },
): Promise<ProjectMembership> {
  const roleIds = normalizeRoleIds(input.roleIds);
  if (roleIds.length === 0) {
    throw new Error('กรุณาเลือกอย่างน้อย 1 บทบาท (Role)');
  }

  let personId: string | null = null;
  let groupId: string | null = null;
  let opPrincipalId: number | null = null;
  let principalName = '';

  if (input.principalType === 'user') {
    personId = (input.personId ?? '').trim() || null;
    if (!personId) throw new Error('กรุณาระบุพนักงาน (personId)');
    const rows = await db.query<{
      id: string;
      nickname: string;
      full_name: string;
      openproject_user_id: number | null;
    }>(`SELECT id, nickname, full_name, openproject_user_id FROM people WHERE id = $1 LIMIT 1`, [
      personId,
    ]);
    if (!rows[0]) throw new Error(`ไม่พบบุคลากร "${personId}"`);
    principalName = rows[0].nickname?.trim() || rows[0].full_name?.trim() || rows[0].id;
    opPrincipalId = rows[0].openproject_user_id ?? null;
  } else {
    groupId = (input.groupId ?? '').trim() || null;
    if (!groupId) throw new Error('กรุณาระบุกรุ๊ป (groupId)');
    const rows = await db.query<{
      id: string;
      name: string;
      op_group_id: number | null;
    }>(`SELECT id, name, op_group_id FROM master_groups WHERE id = $1 LIMIT 1`, [groupId]);
    if (!rows[0]) throw new Error(`ไม่พบกรุ๊ป "${groupId}"`);
    principalName = rows[0].name;
    opPrincipalId = rows[0].op_group_id ?? null;
  }

  const savedId = await db.tx(async (tx) => {
    const byId = input.id?.trim()
      ? await tx.query<{ id: string }>(
          `SELECT id FROM project_memberships WHERE id = $1 AND project_id = $2 LIMIT 1`,
          [input.id.trim(), input.projectId],
        )
      : [];
    const byPrincipal =
      input.principalType === 'user'
        ? await tx.query<{ id: string }>(
            `SELECT id FROM project_memberships WHERE project_id = $1 AND principal_type = 'user' AND person_id = $2 LIMIT 1`,
            [input.projectId, personId],
          )
        : await tx.query<{ id: string }>(
            `SELECT id FROM project_memberships WHERE project_id = $1 AND principal_type = 'group' AND group_id = $2 LIMIT 1`,
            [input.projectId, groupId],
          );

    const targetId = byId[0]?.id ?? byPrincipal[0]?.id ?? `pm-local-${randomUUID().slice(0, 8)}`;
    const source: MasterSource = input.source === 'openproject' ? 'openproject' : 'local';

    if (byId[0] || byPrincipal[0]) {
      await tx.query(
        `UPDATE project_memberships
         SET project_identifier = $2,
             principal_type = $3,
             person_id = $4,
             group_id = $5,
             op_principal_id = $6,
             principal_name = $7,
             role_ids = $8,
             updated_at = now()
         WHERE id = $1`,
        [
          targetId,
          input.projectIdentifier,
          input.principalType,
          personId,
          groupId,
          opPrincipalId,
          principalName,
          roleIds,
        ],
      );
    } else {
      await tx.query(
        `INSERT INTO project_memberships (
           id, project_id, project_identifier, principal_type, person_id, group_id,
           op_principal_id, principal_name, role_ids, source, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
        [
          targetId,
          input.projectId,
          input.projectIdentifier,
          input.principalType,
          personId,
          groupId,
          opPrincipalId,
          principalName,
          roleIds,
          source,
        ],
      );
    }
    return targetId;
  });

  const all = await listProjectMemberships(db, input.projectId);
  const found = all.find((m) => m.id === savedId);
  if (!found) {
    throw new Error('บันทึกสมาชิกโปรเจกต์ไม่สำเร็จ');
  }
  return found;
}

export async function deleteProjectMembership(
  db: Queryable,
  projectId: number,
  membershipId: string,
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `DELETE FROM project_memberships WHERE id = $1 AND project_id = $2 RETURNING id`,
    [membershipId, projectId],
  );
  return rows.length > 0;
}

export async function syncProjectMembershipsFromOpenProject(
  db: Db,
  params: {
    projectId: number;
    projectIdentifier: string;
    memberships: readonly OpMembership[];
  },
): Promise<{ synced: number; removed: number; memberships: ProjectMembership[] }> {
  let synced = 0;
  let removed = 0;

  await db.tx(async (tx) => {
    const [peopleRows, groupRows, roleRows] = await Promise.all([
      tx.query<{ id: string; openproject_user_id: number | null; nickname: string; full_name: string }>(
        `SELECT id, openproject_user_id, nickname, full_name FROM people WHERE openproject_user_id IS NOT NULL`,
      ),
      tx.query<{ id: string; op_group_id: number | null; name: string }>(
        `SELECT id, op_group_id, name FROM master_groups WHERE op_group_id IS NOT NULL`,
      ),
      tx.query<RoleRefRow>(`SELECT id, op_role_id, name, code, base_access FROM master_roles`),
    ]);

    const personByOpId = new Map<number, { id: string; name: string }>();
    for (const p of peopleRows) {
      if (p.openproject_user_id != null) {
        personByOpId.set(p.openproject_user_id, {
          id: p.id,
          name: p.nickname?.trim() || p.full_name?.trim() || p.id,
        });
      }
    }

    const groupByOpId = new Map<number, { id: string; name: string }>();
    for (const g of groupRows) {
      if (g.op_group_id != null) {
        groupByOpId.set(g.op_group_id, { id: g.id, name: g.name });
      }
    }

    const roleByOpId = new Map<number, string>();
    const roleByLowerName = new Map<string, string>();
    for (const r of roleRows) {
      if (r.op_role_id != null) {
        roleByOpId.set(r.op_role_id, r.id);
      }
      roleByLowerName.set(r.name.trim().toLowerCase(), r.id);
    }

    const seenOpIds: number[] = [];

    for (const m of params.memberships) {
      const parsed = parseOpPrincipalHref(m._links?.principal?.href);
      if (!parsed) continue;

      const principalType = parsed.principalType;
      const opPrincipalId = parsed.opPrincipalId;
      const personHit = principalType === 'user' ? personByOpId.get(opPrincipalId) : undefined;
      const groupHit = principalType === 'group' ? groupByOpId.get(opPrincipalId) : undefined;
      const personId = personHit?.id ?? null;
      const groupId = groupHit?.id ?? null;
      const principalName =
        personHit?.name ||
        groupHit?.name ||
        m._links?.principal?.title?.trim() ||
        `${principalType === 'group' ? 'Group' : 'User'} #${opPrincipalId}`;

      const roleIds: string[] = [];
      for (const link of m._links?.roles ?? []) {
        const opRoleId = idFromHref(link?.href);
        const byId = opRoleId != null ? roleByOpId.get(opRoleId) : undefined;
        const byName = link?.title ? roleByLowerName.get(link.title.trim().toLowerCase()) : undefined;
        const resolved = byId ?? byName;
        if (resolved && !roleIds.includes(resolved)) {
          roleIds.push(resolved);
        }
      }

      const id = `pm-op-${m.id}`;
      seenOpIds.push(m.id);

      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM project_memberships
         WHERE op_membership_id = $1
            OR (project_id = $2 AND principal_type = $3 AND COALESCE(person_id, '') = $4 AND COALESCE(group_id, '') = $5 AND COALESCE(op_principal_id, 0) = $6)
         LIMIT 1`,
        [m.id, params.projectId, principalType, personId ?? '', groupId ?? '', opPrincipalId],
      );

      if (existing[0]) {
        await tx.query(
          `UPDATE project_memberships
           SET op_membership_id = $2,
               project_identifier = $3,
               principal_type = $4,
               person_id = $5,
               group_id = $6,
               op_principal_id = $7,
               principal_name = $8,
               role_ids = $9,
               updated_at = now()
           WHERE id = $1`,
          [
            existing[0].id,
            m.id,
            params.projectIdentifier,
            principalType,
            personId,
            groupId,
            opPrincipalId,
            principalName,
            roleIds,
          ],
        );
      } else {
        await tx.query(
          `INSERT INTO project_memberships (
             id, op_membership_id, project_id, project_identifier, principal_type,
             person_id, group_id, op_principal_id, principal_name, role_ids, source, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'openproject', now())`,
          [
            id,
            m.id,
            params.projectId,
            params.projectIdentifier,
            principalType,
            personId,
            groupId,
            opPrincipalId,
            principalName,
            roleIds,
          ],
        );
      }
      synced += 1;
    }

    if (seenOpIds.length > 0) {
      const del = await tx.query<{ id: string }>(
        `DELETE FROM project_memberships
         WHERE project_id = $1 AND source = 'openproject' AND op_membership_id IS NOT NULL
           AND NOT (op_membership_id = ANY($2::int[]))
         RETURNING id`,
        [params.projectId, seenOpIds],
      );
      removed = del.length;
    } else {
      const del = await tx.query<{ id: string }>(
        `DELETE FROM project_memberships
         WHERE project_id = $1 AND source = 'openproject'
         RETURNING id`,
        [params.projectId],
      );
      removed = del.length;
    }
  });

  const memberships = await listProjectMemberships(db, params.projectId);
  return { synced, removed, memberships };
}

export async function getProjectMembershipCounts(
  db: Queryable,
): Promise<Map<number, { total: number; userCount: number; groupCount: number }>> {
  const result = new Map<number, { total: number; userCount: number; groupCount: number }>();
  try {
    const rows = await db.query<{
      project_id: number;
      user_cnt: string | number;
      group_cnt: string | number;
    }>(
      `SELECT project_id,
              COUNT(*) FILTER (WHERE principal_type = 'user') AS user_cnt,
              COUNT(*) FILTER (WHERE principal_type = 'group') AS group_cnt
       FROM project_memberships
       GROUP BY project_id`,
    );
    for (const r of rows) {
      const userCount = Number(r.user_cnt) || 0;
      const groupCount = Number(r.group_cnt) || 0;
      result.set(Number(r.project_id), {
        total: userCount + groupCount,
        userCount,
        groupCount,
      });
    }
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== '42P01') throw err;
  }
  return result;
}

export async function getPersonMembershipContext(
  db: Queryable,
  personId: string,
): Promise<{
  groupIds: string[];
  groupNames: string[];
  memberProjectIds: Set<number>;
}> {
  const cleanId = personId.trim();
  if (!cleanId) {
    return { groupIds: [], groupNames: [], memberProjectIds: new Set() };
  }
  try {
    const groupRows = await db.query<{ id: string; name: string }>(
      `SELECT g.id, g.name
       FROM master_group_members gm
       JOIN master_groups g ON g.id = gm.group_id
       WHERE gm.person_id = $1 AND g.active = true
       ORDER BY g.sort_order ASC, g.name ASC`,
      [cleanId],
    );
    const groupIds = groupRows.map((g) => g.id);
    const groupNames = groupRows.map((g) => g.name);

    const projectRows =
      groupIds.length > 0
        ? await db.query<{ project_id: number }>(
            `SELECT DISTINCT project_id FROM project_memberships
             WHERE (principal_type = 'user' AND person_id = $1)
                OR (principal_type = 'group' AND group_id = ANY($2::text[]))`,
            [cleanId, groupIds],
          )
        : await db.query<{ project_id: number }>(
            `SELECT DISTINCT project_id FROM project_memberships
             WHERE principal_type = 'user' AND person_id = $1`,
            [cleanId],
          );

    return {
      groupIds,
      groupNames,
      memberProjectIds: new Set(projectRows.map((r) => Number(r.project_id))),
    };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === '42P01') {
      return { groupIds: [], groupNames: [], memberProjectIds: new Set() };
    }
    throw err;
  }
}

export async function resolvePersonEffectivePermissions(
  db: Queryable,
  personId: string,
  projectId?: number | null,
): Promise<EffectivePersonPermissionsSnapshot | null> {
  const person = await getPerson(db, personId);
  if (!person) return null;

  const [ctx, master, overrides, baseMatrix, projectMemberships] = await Promise.all([
    getPersonMembershipContext(db, personId),
    getMasterRegistrySnapshot(db, { activeOnly: false }),
    getAllMasterRolePermissionOverrides(db),
    getRbacMatrix(db),
    projectId != null ? listProjectMemberships(db, projectId) : Promise.resolve([]),
  ]);

  return resolveEffectiveUserPermissions({
    personId: person.id,
    accountAccess: (person.access ?? 'member') as AccessRole,
    groupIds: ctx.groupIds,
    groupNames: ctx.groupNames,
    projectId: projectId ?? null,
    projectMemberships,
    masterRoles: master.roles,
    masterRoleOverrides: overrides,
    baseMatrix,
  });
}
