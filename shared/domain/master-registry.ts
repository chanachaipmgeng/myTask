import { AccessRole, TicketType, Track, WorkflowStatus } from './models';
import { RBAC_MODULES, RbacRolePermission } from './rbac';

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
