import type { AccessRole } from '../../../shared/domain/models';
import {
  AccessChange,
  AccessPersonInput,
  AccessPlan,
  AccessSource,
  deriveAccess,
  DerivedAccess,
  isAccessRole,
  PersonRoleGrant,
  planAccessChanges,
} from '../../../shared/domain/access-from-roles';
import type { Queryable } from '../db/db.service';
import { deleteSessionsByPerson } from './sessions.repo';

interface GrantRow {
  person_id: string;
  role_name: string;
  base_access: string;
  project_id: number;
  via_group: string | null;
}

/**
 * Every active myProject role each person holds, directly or through a group membership.
 * Inactive roles in master_roles are ignored, so an admin can take a role out of the mapping.
 */
export async function loadRoleGrants(db: Queryable, personId?: string): Promise<Map<string, PersonRoleGrant[]>> {
  const rows = await db.query<GrantRow>(
    `SELECT m.person_id, r.name AS role_name, r.base_access, m.project_id, NULL::text AS via_group
       FROM project_memberships m
       CROSS JOIN LATERAL unnest(m.role_ids) AS rid
       JOIN master_roles r ON r.id = rid AND r.active
      WHERE m.principal_type = 'user' AND m.person_id IS NOT NULL
        AND ($1::text IS NULL OR m.person_id = $1)
     UNION ALL
     SELECT gm.person_id, r.name, r.base_access, m.project_id, g.name
       FROM project_memberships m
       JOIN master_group_members gm ON gm.group_id = m.group_id
       LEFT JOIN master_groups g ON g.id = m.group_id
       CROSS JOIN LATERAL unnest(m.role_ids) AS rid
       JOIN master_roles r ON r.id = rid AND r.active
      WHERE m.principal_type = 'group'
        AND ($1::text IS NULL OR gm.person_id = $1)`,
    [personId ?? null],
  );
  const byPerson = new Map<string, PersonRoleGrant[]>();
  for (const row of rows) {
    if (!isAccessRole(row.base_access)) continue;
    const list = byPerson.get(row.person_id) ?? [];
    list.push({
      roleName: row.role_name,
      baseAccess: row.base_access,
      projectId: Number(row.project_id),
      viaGroup: row.via_group,
    });
    byPerson.set(row.person_id, list);
  }
  return byPerson;
}

interface PersonAccessRow {
  id: string;
  nickname: string;
  access: AccessRole;
  access_source: string | null;
  op_admin: boolean | null;
  active: boolean;
}

async function loadPeopleForAccess(db: Queryable): Promise<AccessPersonInput[]> {
  const rows = await db.query<PersonAccessRow>(
    `SELECT id, nickname, access, access_source, op_admin, active FROM people ORDER BY nickname`,
  );
  return rows.map((r) => ({
    id: r.id,
    nickname: r.nickname,
    access: isAccessRole(r.access) ? r.access : 'member',
    accessSource: r.access_source === 'manual' ? 'manual' : 'myproject',
    opAdmin: r.op_admin === true,
    active: r.active,
  }));
}

export async function previewAccessFromMyProject(db: Queryable): Promise<AccessPlan> {
  const [people, grants] = await Promise.all([loadPeopleForAccess(db), loadRoleGrants(db)]);
  return planAccessChanges(people, grants);
}

/** Access a person would get from their myProject roles (for the person editor). */
export async function derivedAccessFor(db: Queryable, personId: string): Promise<DerivedAccess> {
  const [grants, rows] = await Promise.all([
    loadRoleGrants(db, personId),
    db.query<{ op_admin: boolean | null }>(`SELECT op_admin FROM people WHERE id = $1`, [personId]),
  ]);
  return deriveAccess(grants.get(personId) ?? [], rows[0]?.op_admin === true);
}

/**
 * Sets each following person's access to what their roles give. Changed people are signed out,
 * so the new menus and permissions apply at their next sign-in, as with a manual change.
 */
export async function applyAccessFromMyProject(
  db: Queryable,
  opts: { personIds?: readonly string[] } = {},
): Promise<AccessChange[]> {
  const plan = await previewAccessFromMyProject(db);
  const only = opts.personIds ? new Set(opts.personIds) : null;
  const changes = plan.changes.filter((c) => !only || only.has(c.personId));
  for (const change of changes) {
    await db.query(
      `UPDATE people SET access = $2 WHERE id = $1 AND access_source = 'myproject'`,
      [change.personId, change.next],
    );
    await deleteSessionsByPerson(db, change.personId);
  }
  return changes;
}

export async function setAccessSource(db: Queryable, personId: string, source: AccessSource): Promise<void> {
  await db.query(`UPDATE people SET access_source = $2 WHERE id = $1`, [personId, source]);
}

export async function setOpAdminFlags(db: Queryable, flags: ReadonlyMap<string, boolean>): Promise<void> {
  for (const [personId, opAdmin] of flags) {
    await db.query(`UPDATE people SET op_admin = $2 WHERE id = $1 AND op_admin IS DISTINCT FROM $2`, [
      personId,
      opAdmin,
    ]);
  }
}
