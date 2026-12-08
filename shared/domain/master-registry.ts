import { AccessRole, TicketType, Track, WorkflowStatus } from './models';
import { RBAC_MODULES, RbacAction, RbacRolePermission } from './rbac';

export const MASTER_TICKET_TYPES: readonly TicketType[] = [
  'Feature',
  'CR',
  'Bug-Investigate',
  'Bug-Fix',
  'Spike',
  'Ops',
  'TechDebt',
];

export const MASTER_TRACKS: readonly Track[] = [
  'Implement',
  'RD',
  'IMP',
  'RND',
  'QA',
  'UXBA',
  'SUP',
  'INFRA',
];

export type MasterSource = 'openproject' | 'local';

export interface MasterGroup {
  id: string;
  opGroupId: number | null;
  name: string;
  description: string;
  teamId: string | null;
  active: boolean;
  sortOrder: number;
  source: MasterSource;
  memberIds: string[];
  memberCount: number;
  updatedAt?: string;
}

export interface MasterType {
  id: string;
  opTypeId: number | null;
  name: string;
  color: string | null;
  isMilestone: boolean;
  scoringCategory: TicketType;
  defaultTrack: Track | null;
  active: boolean;
  sortOrder: number;
  source: MasterSource;
  updatedAt?: string;
}

export interface MasterStatus {
  id: string;
  opStatusId: number | null;
  name: string;
  color: string | null;
  isClosed: boolean;
  stageBucket: WorkflowStatus;
  isFairCutoff: boolean;
  isReopenTrigger: boolean;
  active: boolean;
  sortOrder: number;
  source: MasterSource;
  updatedAt?: string;
}

export interface MasterPriority {
  id: string;
  opPriorityId: number | null;
  name: string;
  color: string | null;
  rankOrder: number;
  isDefault: boolean;
  active: boolean;
  source: MasterSource;
  updatedAt?: string;
}

export interface MasterRole {
  id: string;
  opRoleId: number | null;
  name: string;
  code: string | null;
  baseAccess: AccessRole;
  description: string;
  active: boolean;
  sortOrder: number;
  source: MasterSource;
  overrideCount: number;
  updatedAt?: string;
}

export interface MasterRolePermission {
  roleId: string;
  moduleKey: string;
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canApprove: boolean;
  canSync: boolean;
  canExport: boolean;
  isOverride?: boolean;
  updatedAt?: string;
  updatedBy?: string | null;
}

export interface MasterRegistrySnapshot {
  groups: MasterGroup[];
  types: MasterType[];
  statuses: MasterStatus[];
  priorities: MasterPriority[];
  roles: MasterRole[];
}

export function slugifyMasterId(prefix: string, name: string, opId?: number | null): string {
  const cleanPrefix = prefix.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'm';
  if (opId != null && Number.isFinite(opId) && opId > 0) {
    return `${cleanPrefix}-op-${Math.trunc(opId)}`;
  }
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9ก-๙]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const slug = ascii || 'item';
  return `${cleanPrefix}-${slug}`;
}

export function extractRoleCode(roleName: string): string | null {
  const match = /^\s*(\d{2}|XX)\b/i.exec(roleName);
  return match ? match[1]!.toUpperCase() : null;
}

export function inferBaseAccessFromOpRole(roleName: string): AccessRole {
  const clean = roleName.trim();
  const lower = clean.toLowerCase();
  const code = extractRoleCode(clean);

  if (code === '99' || code === '98' || /\badministrator\b/i.test(lower)) {
    return 'admin';
  }
  if (code === '00' || code === '01' || /\bgeneral\s*manager\b|\bmanagement\b|\bexecutive\b/i.test(lower)) {
    return 'executive';
  }
  if (
    code === '10' ||
    code === '20' ||
    code === '30' ||
    code === '40' ||
    (/\bmanager\b/i.test(lower) && !/\baccount\s*manager\b/i.test(lower))
  ) {
    return 'manager';
  }
  if (
    code === '11' ||
    code === '02' ||
    /\bco-?ordinator\b|\baccount\s*manager\b|\blead\b/i.test(lower)
  ) {
    return 'lead';
  }
  return 'member';
}

export function inferStatusSemantics(
  name: string,
  isClosed: boolean,
  statusMap?: Record<string, WorkflowStatus>,
): {
  stageBucket: WorkflowStatus;
  isFairCutoff: boolean;
  isReopenTrigger: boolean;
  active: boolean;
} {
  const clean = name.trim();
  const lower = clean.toLowerCase();
  const active = !/\*?\s*not\s*use/i.test(lower);
  const isFairCutoff = /^\*?developed$/i.test(lower) || /ready\s*for\s*qa/i.test(lower);
  const isReopenTrigger = /test\s*failed|re-?work|reopen/i.test(lower);

  let mapped: WorkflowStatus | undefined;
  if (statusMap) {
    for (const [k, v] of Object.entries(statusMap)) {
      if (k.trim().toLowerCase() === lower) {
        mapped = v;
        break;
      }
    }
  }

  let stageBucket: WorkflowStatus;
  if (mapped) {
    stageBucket = mapped;
  } else if (isClosed || /closed|done|resolved|tested and implement|rejected|cancelled/i.test(lower)) {
    stageBucket = 'Done';
  } else if (isReopenTrigger) {
    stageBucket = 'Reopened';
  } else if (isFairCutoff) {
    stageBucket = 'Ready for QA';
  } else if (/testing|in\s*qa|\bqa\b/i.test(lower)) {
    stageBucket = 'In QA';
  } else if (/review/i.test(lower)) {
    stageBucket = 'Code Review';
  } else if (/progress|development|delayed|monitor|information|request more/i.test(lower)) {
    stageBucket = 'In Progress';
  } else {
    stageBucket = 'Backlog';
  }

  return { stageBucket, isFairCutoff, isReopenTrigger, active };
}

export function inferPriorityRank(name: string): number {
  const lower = name.trim().toLowerCase();
  if (lower.includes('immediate') || lower.includes('urgent') || lower.includes('critical')) return 10;
  if (lower.includes('high')) return 20;
  if (lower.includes('normal') || lower.includes('medium')) return 30;
  if (lower.includes('low')) return 40;
  return 50;
}

export function resolveEffectiveMasterRolePermissions(
  role: Pick<MasterRole, 'id' | 'baseAccess'>,
  overrides: readonly MasterRolePermission[],
  baseMatrix: readonly RbacRolePermission[],
): MasterRolePermission[] {
  const overrideByModule = new Map<string, MasterRolePermission>();
  for (const row of overrides) {
    if (row.roleId === role.id) {
      overrideByModule.set(row.moduleKey, { ...row, isOverride: true });
    }
  }
  const baseByModule = new Map<string, RbacRolePermission>();
  for (const row of baseMatrix) {
    if (row.role === role.baseAccess) {
      baseByModule.set(row.moduleKey, row);
    }
  }

  return RBAC_MODULES.map((mod) => {
    const ov = overrideByModule.get(mod.key);
    if (ov) return ov;
    const base = baseByModule.get(mod.key);
    return {
      roleId: role.id,
      moduleKey: mod.key,
      canView: Boolean(base?.canView),
      canCreate: Boolean(base?.canCreate),
      canEdit: Boolean(base?.canEdit),
      canDelete: Boolean(base?.canDelete),
      canApprove: Boolean(base?.canApprove),
      canSync: Boolean(base?.canSync),
      canExport: Boolean(base?.canExport),
      isOverride: false,
      updatedAt: base?.updatedAt,
      updatedBy: base?.updatedBy ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Phase 2: Project Memberships & Master-Driven Sync / Workflow Helpers
// ---------------------------------------------------------------------------

export type ProjectMembershipPrincipalType = 'user' | 'group';

export interface ProjectMembershipRoleRef {
  id: string;
  name: string;
  code?: string | null;
  baseAccess: AccessRole;
}

export interface ProjectMembership {
  id: string;
  opMembershipId?: number | null;
  projectId: number;
  projectIdentifier: string;
  principalType: ProjectMembershipPrincipalType;
  personId?: string | null;
  groupId?: string | null;
  opPrincipalId?: number | null;
  principalName: string;
  groupMemberCount?: number;
  roleIds: string[];
  roles: ProjectMembershipRoleRef[];
  source: MasterSource;
  updatedAt?: string;
}

export function parseOpPrincipalHref(
  href: string | null | undefined,
): { principalType: ProjectMembershipPrincipalType; opPrincipalId: number } | null {
  if (!href) return null;
  const userMatch = /\/users\/(\d+)(?:$|[/?#])/i.exec(href.trim());
  if (userMatch) {
    return { principalType: 'user', opPrincipalId: Number(userMatch[1]) };
  }
  const groupMatch = /\/groups\/(\d+)(?:$|[/?#])/i.exec(href.trim());
  if (groupMatch) {
    return { principalType: 'group', opPrincipalId: Number(groupMatch[1]) };
  }
  return null;
}

export interface MasterMapperRules {
  statusStageMap: Record<string, WorkflowStatus>;
  typeCategoryMap: Record<string, TicketType>;
  defaultTrackByOpType: Record<string, Track>;
  fairCutoffStatusNames: string[];
  reopenTriggerStatusNames: string[];
  closedStatusNames: string[];
}

export function buildMasterMapperRules(
  snapshot: Pick<MasterRegistrySnapshot, 'types' | 'statuses'>,
): MasterMapperRules {
  const statusStageMap: Record<string, WorkflowStatus> = {};
  const fairCutoffStatusNames: string[] = [];
  const reopenTriggerStatusNames: string[] = [];
  const closedStatusNames: string[] = [];

  for (const s of snapshot.statuses ?? []) {
    const cleanName = s.name.trim();
    if (!cleanName) continue;
    statusStageMap[cleanName] = s.stageBucket;
    const lower = cleanName.toLowerCase();
    if (s.isFairCutoff) {
      fairCutoffStatusNames.push(lower);
    }
    if (s.isReopenTrigger) {
      reopenTriggerStatusNames.push(lower);
    }
    if (s.isClosed || s.stageBucket === 'Done') {
      closedStatusNames.push(lower);
    }
  }

  const typeCategoryMap: Record<string, TicketType> = {};
  const defaultTrackByOpType: Record<string, Track> = {};
  for (const t of snapshot.types ?? []) {
    const cleanName = t.name.trim();
    if (!cleanName) continue;
    typeCategoryMap[cleanName] = t.scoringCategory;
    if (t.defaultTrack) {
      defaultTrackByOpType[cleanName.toLowerCase()] = t.defaultTrack;
    }
  }

  return {
    statusStageMap,
    typeCategoryMap,
    defaultTrackByOpType,
    fairCutoffStatusNames,
    reopenTriggerStatusNames,
    closedStatusNames,
  };
}

export function applyMasterStatusToTicketPatch(
  masterStatuses: readonly MasterStatus[],
  opStatusName: string | null | undefined,
): {
  opStatus: string;
  workflowStatus: WorkflowStatus;
  isClosed: boolean;
  isFairCutoff: boolean;
  isReopenTrigger: boolean;
} | null {
  const q = (opStatusName ?? '').trim().toLowerCase();
  if (!q) return null;
  const hit = masterStatuses.find((s) => s.name.trim().toLowerCase() === q);
  if (!hit) return null;
  return {
    opStatus: hit.name,
    workflowStatus: hit.stageBucket,
    isClosed: hit.isClosed || hit.stageBucket === 'Done',
    isFairCutoff: hit.isFairCutoff,
    isReopenTrigger: hit.isReopenTrigger,
  };
}

/** An OpenProject status a board stage can be written back as. */
export interface OpStatusCandidate {
  id: number;
  name: string;
}

/**
 * OpenProject statuses that land in `stage`, most preferred first (registry sort order).
 * Empty when the stage has no OpenProject counterpart (e.g. Code Review on myProject).
 */
export function opStatusCandidatesForStage(
  masterStatuses: readonly MasterStatus[],
  stage: WorkflowStatus,
): OpStatusCandidate[] {
  return masterStatuses
    .filter((s) => s.active && s.stageBucket === stage && typeof s.opStatusId === 'number')
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((s) => ({ id: s.opStatusId as number, name: s.name.trim() }));
}

/**
 * First candidate the work package's workflow allows. `allowedIds` null means the
 * allowed list is unknown, so the first candidate is used and OpenProject decides.
 */
export function pickAllowedOpStatus(
  candidates: readonly OpStatusCandidate[],
  allowedIds: ReadonlySet<number> | null,
): OpStatusCandidate | null {
  if (!allowedIds) {
    return candidates[0] ?? null;
  }
  return candidates.find((c) => allowedIds.has(c.id)) ?? null;
}

// ---------------------------------------------------------------------------
// Phase 3: Dynamic Effective Role Permissions & Project Membership Access
// ---------------------------------------------------------------------------

export const ROLE_TIER_RANK: Record<AccessRole, number> = {
  admin: 5,
  executive: 4,
  manager: 3,
  lead: 2,
  member: 1,
};

export interface ResolvedProjectRoleSource {
  roleId: string;
  roleName: string;
  code?: string | null;
  baseAccess: AccessRole;
  via: 'user' | 'group' | 'account_tier';
  groupName?: string;
}

export interface EffectivePersonPermissionsSnapshot {
  personId: string;
  projectId: number | null;
  accountAccess: AccessRole;
  highestRoleAccess: AccessRole;
  groupIds: string[];
  groupNames: string[];
  projectRoles: ResolvedProjectRoleSource[];
  modules: MasterRolePermission[];
}

export function isUserMemberOfProject(
  personId: string,
  userGroupIds: readonly string[],
  projectMemberships: readonly ProjectMembership[],
): boolean {
  const cleanPerson = personId.trim();
  if (!cleanPerson) return false;
  const groupSet = new Set(userGroupIds.map((g) => g.trim()).filter(Boolean));
  return projectMemberships.some(
    (m) =>
      (m.principalType === 'user' && m.personId === cleanPerson) ||
      (m.principalType === 'group' && Boolean(m.groupId) && groupSet.has(m.groupId!)),
  );
}

export function resolvePersonProjectRoles(
  personId: string,
  userGroupIds: readonly string[],
  projectMemberships: readonly ProjectMembership[],
  masterRoles: readonly MasterRole[],
): ResolvedProjectRoleSource[] {
  const cleanPerson = personId.trim();
  const groupSet = new Set(userGroupIds.map((g) => g.trim()).filter(Boolean));
  const roleMap = new Map(masterRoles.map((r) => [r.id, r] as const));
  const seenKey = new Set<string>();
  const out: ResolvedProjectRoleSource[] = [];

  for (const m of projectMemberships) {
    const isDirect = m.principalType === 'user' && m.personId === cleanPerson;
    const isGroup = m.principalType === 'group' && Boolean(m.groupId) && groupSet.has(m.groupId!);
    if (!isDirect && !isGroup) continue;

    for (const rid of m.roleIds ?? []) {
      const roleDef = roleMap.get(rid);
      const refFromRow = m.roles?.find((r) => r.id === rid);
      const roleName = roleDef?.name ?? refFromRow?.name ?? rid;
      const code = roleDef?.code ?? refFromRow?.code ?? null;
      const baseAccess = roleDef?.baseAccess ?? refFromRow?.baseAccess ?? 'member';
      const via: 'user' | 'group' = isDirect ? 'user' : 'group';
      const groupName = isGroup ? m.principalName : undefined;
      const dedupKey = `${rid}:${via}:${groupName ?? ''}`;
      if (seenKey.has(dedupKey)) continue;
      seenKey.add(dedupKey);
      out.push({ roleId: rid, roleName, code, baseAccess, via, ...(groupName ? { groupName } : {}) });
    }
  }
  return out;
}

export function resolveEffectiveUserPermissions(params: {
  personId: string;
  accountAccess: AccessRole;
  groupIds: readonly string[];
  groupNames?: readonly string[];
  projectId?: number | null;
  projectMemberships?: readonly ProjectMembership[];
  masterRoles: readonly MasterRole[];
  masterRoleOverrides: readonly MasterRolePermission[];
  baseMatrix: readonly RbacRolePermission[];
}): EffectivePersonPermissionsSnapshot {
  const projectId = params.projectId ?? null;
  const projectRoles =
    projectId != null && params.projectMemberships?.length
      ? resolvePersonProjectRoles(
          params.personId,
          params.groupIds,
          params.projectMemberships,
          params.masterRoles,
        )
      : [];

  let modules: MasterRolePermission[];
  let highestRoleAccess: AccessRole = params.accountAccess;

  if (params.accountAccess === 'admin' || projectRoles.length === 0) {
    const baseByMod = new Map(
      params.baseMatrix
        .filter((r) => r.role === params.accountAccess)
        .map((r) => [r.moduleKey, r] as const),
    );
    modules = RBAC_MODULES.map((mod) => {
      const base = baseByMod.get(mod.key);
      return {
        roleId: `tier:${params.accountAccess}`,
        moduleKey: mod.key,
        canView: Boolean(base?.canView),
        canCreate: Boolean(base?.canCreate),
        canEdit: Boolean(base?.canEdit),
        canDelete: Boolean(base?.canDelete),
        canApprove: Boolean(base?.canApprove),
        canSync: Boolean(base?.canSync),
        canExport: Boolean(base?.canExport),
        isOverride: false,
      };
    });
  } else {
    const distinctRoleIds = Array.from(new Set(projectRoles.map((r) => r.roleId)));
    const roleMap = new Map(params.masterRoles.map((r) => [r.id, r] as const));
    const perRoleTables = distinctRoleIds.map((rid) => {
      const ref = projectRoles.find((pr) => pr.roleId === rid)!;
      const roleObj = roleMap.get(rid) ?? { id: rid, baseAccess: ref.baseAccess };
      return resolveEffectiveMasterRolePermissions(roleObj, params.masterRoleOverrides, params.baseMatrix);
    });

    let bestRank = 0;
    for (const r of projectRoles) {
      const rank = ROLE_TIER_RANK[r.baseAccess] ?? 1;
      if (rank > bestRank) {
        bestRank = rank;
        highestRoleAccess = r.baseAccess;
      }
    }

    modules = RBAC_MODULES.map((mod, idx) => {
      const merged: MasterRolePermission = {
        roleId: distinctRoleIds.join(','),
        moduleKey: mod.key,
        canView: false,
        canCreate: false,
        canEdit: false,
        canDelete: false,
        canApprove: false,
        canSync: false,
        canExport: false,
        isOverride: false,
      };
      for (const tbl of perRoleTables) {
        const cell = tbl[idx];
        if (!cell) continue;
        if (cell.canView) merged.canView = true;
        if (cell.canCreate) merged.canCreate = true;
        if (cell.canEdit) merged.canEdit = true;
        if (cell.canDelete) merged.canDelete = true;
        if (cell.canApprove) merged.canApprove = true;
        if (cell.canSync) merged.canSync = true;
        if (cell.canExport) merged.canExport = true;
        if (cell.isOverride) merged.isOverride = true;
      }
      return merged;
    });
  }

  return {
    personId: params.personId,
    projectId,
    accountAccess: params.accountAccess,
    highestRoleAccess,
    groupIds: [...params.groupIds],
    groupNames: [...(params.groupNames ?? [])],
    projectRoles,
    modules,
  };
}

export function hasModulePermission(
  modules: readonly MasterRolePermission[],
  moduleKey: string,
  action: RbacAction,
): boolean {
  const row = modules.find((m) => m.moduleKey === moduleKey);
  return Boolean(row?.[action]);
}

const OP_GROUP_TEAM_PREFIXES: readonly [prefix: string, teamId: string][] = [
  ['RD-', 'rd-research-and-development'],
  ['OP-', 'op-operations'],
  ['EOS-', 'op-operations'],
  ['AS-', 'op-operations'],
  ['BD-', 'bd-business-development'],
  ['AC-', 'ac-finance-and-accounting'],
  ['HR-', 'hr-human-resource'],
  ['EX-', 'ex-executive'],
  ['IT-', 'it-information-technology'],
  ['SA-', 'it-information-technology'],
  ['OS-', 'os-outsourcing-services'],
];

/** Infers canonical scorecard teamId from OpenProject group name prefix when team exists in knownTeamIds. */
export function inferTeamIdFromOpGroupName(
  groupName: string,
  knownTeamIds: readonly string[],
): string | null {
  const upper = (groupName ?? '').trim().toUpperCase();
  if (!upper) return null;
  let candidate: string | null = null;
  for (const [prefix, teamId] of OP_GROUP_TEAM_PREFIXES) {
    if (upper.startsWith(prefix)) {
      candidate = teamId;
      break;
    }
  }
  if (!candidate) return null;
  const hit = knownTeamIds.find((id) => id.trim().toLowerCase() === candidate!.toLowerCase());
  return hit ?? null;
}

/** Infers default Track from OpenProject WorkPackage Type name prefix/keywords. */
export function inferDefaultTrackFromOpTypeName(typeName: string): Track | null {
  const upper = (typeName ?? '').trim().toUpperCase();
  if (!upper) return null;
  if (upper.startsWith('RD-')) return 'RND';
  if (upper.startsWith('QA-')) return 'QA';
  if (upper.startsWith('UX-') || upper.startsWith('BA-')) return 'UXBA';
  if (upper.startsWith('SE-')) return 'INFRA';
  if (upper.startsWith('CS-') || upper.includes('CUSTOMER')) return 'SUP';
  if (upper.startsWith('DEV-') || upper.startsWith('PM-')) return 'IMP';
  return null;
}
