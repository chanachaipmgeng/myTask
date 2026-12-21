import type { AccessRole } from './models';

/**
 * App access taken from myProject (OpenProject) roles.
 *
 * In myProject a role belongs to one project, so one person can hold many. The app has a
 * single access level per person, so it uses the highest one, after mapping each myProject
 * role to an app level (master_roles.base_access, editable by an admin). A person whose access
 * an admin set by hand ('manual') keeps it; only 'myproject' people follow their roles.
 */
export type AccessSource = 'manual' | 'myproject';

export const ACCESS_RANK: Readonly<Record<AccessRole, number>> = {
  member: 1,
  lead: 2,
  manager: 3,
  executive: 4,
  admin: 5,
};

export const ACCESS_LABEL_TH: Readonly<Record<AccessRole, string>> = {
  admin: 'ผู้ดูแลระบบ',
  executive: 'ผู้บริหาร',
  manager: 'ผู้จัดการ',
  lead: 'หัวหน้าทีม',
  member: 'สมาชิก',
};

/** Thai role names for a notice, e.g.「ผู้ดูแลระบบ หรือหัวหน้าทีม」— user-facing text never shows the role codes. */
export function roleNamesTh(roles: readonly AccessRole[]): string {
  const names = [...new Set(roles)].map((role) => ACCESS_LABEL_TH[role]);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(' ')} หรือ${names[names.length - 1]}`;
}

/** Label for the myProject admin flag, which counts as a role giving 'admin'. */
export const OP_ADMIN_ROLE_LABEL = 'ผู้ดูแลระบบ myProject';

/** One role a person holds in one myProject project, directly or through a group. */
export interface PersonRoleGrant {
  roleName: string;
  baseAccess: AccessRole;
  projectId: number;
  viaGroup?: string | null;
}

export interface DerivedAccess {
  access: AccessRole;
  /** The role that gave the access; null when the person holds no role (member by default). */
  fromRole: string | null;
  /** Projects in which the person holds that role. */
  projectCount: number;
  /** Set when every such grant came through a group. */
  viaGroup: string | null;
}

export function isAccessRole(value: unknown): value is AccessRole {
  return typeof value === 'string' && value in ACCESS_RANK;
}

export function deriveAccess(grants: readonly PersonRoleGrant[], opAdmin = false): DerivedAccess {
  if (opAdmin) {
    return { access: 'admin', fromRole: OP_ADMIN_ROLE_LABEL, projectCount: 0, viaGroup: null };
  }
  let best: PersonRoleGrant | null = null;
  for (const grant of grants) {
    if (!isAccessRole(grant.baseAccess)) continue;
    if (!best || ACCESS_RANK[grant.baseAccess] > ACCESS_RANK[best.baseAccess]) best = grant;
  }
  if (!best) return { access: 'member', fromRole: null, projectCount: 0, viaGroup: null };

  const same = grants.filter((g) => g.roleName === best!.roleName);
  const projects = new Set(same.map((g) => g.projectId));
  const direct = same.some((g) => !g.viaGroup);
  return {
    access: best.baseAccess,
    fromRole: best.roleName,
    projectCount: projects.size,
    viaGroup: direct ? null : (same[0]?.viaGroup ?? null),
  };
}

export interface AccessPersonInput {
  id: string;
  nickname: string;
  access: AccessRole;
  accessSource: AccessSource;
  opAdmin: boolean;
  active: boolean;
}

export interface AccessChange {
  personId: string;
  nickname: string;
  current: AccessRole;
  next: AccessRole;
  fromRole: string | null;
  projectCount: number;
  viaGroup: string | null;
  active: boolean;
}

export interface AccessPlan {
  changes: AccessChange[];
  /** People who follow myProject, by the access they would have. */
  countsByAccess: Record<AccessRole, number>;
  followingCount: number;
  manualCount: number;
}

/** Who would change if access followed myProject roles. Manual people are never in `changes`. */
export function planAccessChanges(
  people: readonly AccessPersonInput[],
  grantsByPerson: ReadonlyMap<string, readonly PersonRoleGrant[]>,
): AccessPlan {
  const countsByAccess: Record<AccessRole, number> = { admin: 0, executive: 0, manager: 0, lead: 0, member: 0 };
  const changes: AccessChange[] = [];
  let followingCount = 0;
  let manualCount = 0;

  for (const person of people) {
    if (person.accessSource === 'manual') {
      manualCount += 1;
      continue;
    }
    followingCount += 1;
    const derived = deriveAccess(grantsByPerson.get(person.id) ?? [], person.opAdmin);
    countsByAccess[derived.access] += 1;
    if (derived.access === person.access) continue;
    changes.push({
      personId: person.id,
      nickname: person.nickname,
      current: person.access,
      next: derived.access,
      fromRole: derived.fromRole,
      projectCount: derived.projectCount,
      viaGroup: derived.viaGroup,
      active: person.active,
    });
  }

  changes.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      ACCESS_RANK[b.next] - ACCESS_RANK[a.next] ||
      a.nickname.localeCompare(b.nickname),
  );
  return { changes, countsByAccess, followingCount, manualCount };
}
