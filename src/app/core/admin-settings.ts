import { computed, signal } from '@angular/core';
import { SAMPLE_VIEWERS, SampleViewer } from '../data/seed';
import { AccessRole, Level, TrackCode } from './models';
import { normalizeDepartmentTrackOverrides } from '../../../shared/domain/op-team-staging';
import {
  DEFAULT_ON_TIME_TARGET_PCT,
  DEFAULT_TRACK_WEIGHTS,
  TrackWeights,
  WEEKLY_QUOTA,
  normalizeOnTimeTargetPct,
  roundMd,
} from './scoring';
import { currentSession, sessionAccess } from './session';

export interface AlertRules {
  deadline: boolean;
  overrun: boolean;
  overrunLimit: number;
  /** P22-3: own switches; settings saved earlier follow `deadline` (server fills them in). */
  policyAlert?: boolean;
  policyBreach?: boolean;
  /** P22-3: daily Teams summary per team. */
  digestEnabled?: boolean;
  /** Bangkok hour 0-23. */
  digestHour?: number;
  digestWeekdaysOnly?: boolean;
  /** P22-3 part 3: post these events to Teams too (the bell always gets them). */
  notifyDisputes?: boolean;
  notifyRubricChanges?: boolean;
  notifyQaBounce?: boolean;
  /** On-time delivery target (%) for the overview chart line and badges. Default 90. */
  onTimeTargetPct?: number;
}

const LEVELS: readonly Level[] = ['Senior', 'Mid', 'Junior', 'FirstMonth'];

const WORKSPACE_MODE_STORAGE_KEY = 'md-workspace-mode';

function readStoredWorkspaceMode(): AccessRole | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY);
    if (raw === 'admin' || raw === 'executive' || raw === 'manager' || raw === 'lead' || raw === 'member') {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export const weeklyQuotas = signal<Record<Level, number>>({ ...WEEKLY_QUOTA });
export const levelOverrides = signal<Record<string, Level>>({});
export const departmentTrackOverrides = signal<Record<string, TrackCode>>({});
export const accessOverrides = signal<Record<string, AccessRole>>({});
export const viewAsRole = signal<AccessRole | null>(readStoredWorkspaceMode());
export const trackWeights = signal<TrackWeights>(cloneWeights(DEFAULT_TRACK_WEIGHTS));
export const alertRules = signal<AlertRules>({
  deadline: true,
  overrun: true,
  overrunLimit: 1.5,
  onTimeTargetPct: DEFAULT_ON_TIME_TARGET_PCT,
});
/** On-time delivery target (%) — stored with the alert rules so it is saved on the server. */
export const onTimeTargetPct = computed(() => normalizeOnTimeTargetPct(alertRules().onTimeTargetPct));
export const hoursPerMd = signal(6);
export const viewerId = signal(SAMPLE_VIEWERS[0].id);

export const currentViewer = computed(() => {
  const session = currentSession();
  if (session) {
    const overridden = accessOverrides()[session.person.id] ?? session.access;
    return {
      id: session.person.id,
      nickname: session.person.nickname,
      access: overridden,
    } satisfies SampleViewer;
  }
  const found = SAMPLE_VIEWERS.find((viewer) => viewer.id === viewerId()) ?? SAMPLE_VIEWERS[0];
  const overridden = accessOverrides()[found.id] ?? found.access;
  return {
    ...found,
    access: overridden,
  };
});

export const actualRole = computed<AccessRole>(() => {
  const access = sessionAccess();
  if (access) {
    return accessOverrides()[currentSession()?.person.id ?? ''] ?? access;
  }
  // Offline / mock only: fall back to local viewer persona.
  return currentViewer().access ?? 'member';
});

export const effectiveRole = computed<AccessRole>(() => {
  const actual = actualRole();
  const explicit = viewAsRole();
  if (!explicit) {
    return actual;
  }
  if (actual === 'member') {
    return 'member';
  }
  // Unified role-aware sidebar: Lead/Admin only switch down to Member for preview
  return explicit === 'member' ? 'member' : actual;
});

export function setWorkspaceMode(mode: AccessRole | null): AccessRole {
  viewAsRole.set(mode);
  if (typeof window !== 'undefined') {
    try {
      if (mode) {
        window.localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, mode);
      } else {
        window.localStorage.removeItem(WORKSPACE_MODE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  return effectiveRole();
}

export const canEditAdmin = computed(() => {
  const role = effectiveRole();
  const actual = actualRole();
  return role === 'admin' || actual === 'admin' || (!currentSession() && role === 'lead');
});

/** Assign / accept queue proposals: admin, manager, or lead (API rejects member and executive). */
export const canAssignWork = computed(() => {
  const role = effectiveRole();
  return role === 'admin' || role === 'manager' || role === 'lead';
});

/** Capture KPI snapshots for a period: same gate as assign. */
export const canCaptureKpi = canAssignWork;

/** Replacing the stored scores of a locked period is an admin decision (the API enforces it too). */
export const canReplaceLockedKpi = computed(() => effectiveRole() === 'admin');

export function setViewer(id: string): SampleViewer {
  if (SAMPLE_VIEWERS.some((viewer) => viewer.id === id)) {
    viewerId.set(id);
    setWorkspaceMode(null);
  }
  return currentViewer();
}

export function setPersonAccess(personId: string, access: AccessRole): boolean {
  if (
    !canEditAdmin() ||
    !['admin', 'executive', 'manager', 'lead', 'member'].includes(access) ||
    personId.trim() === ''
  ) {
    return false;
  }
  accessOverrides.update((current) => ({ ...current, [personId]: access }));
  return true;
}

export function setWeeklyQuota(level: Level, quota: number): boolean {
  if (!canEditAdmin() || !Number.isFinite(quota) || quota < 0 || quota > 40) {
    return false;
  }
  weeklyQuotas.update((current) => ({ ...current, [level]: roundMd(quota) }));
  return true;
}

export function setPersonLevel(personId: string, level: Level): boolean {
  if (!canEditAdmin() || !LEVELS.includes(level) || personId.trim() === '') {
    return false;
  }
  levelOverrides.update((current) => ({ ...current, [personId]: level }));
  return true;
}

export function setDepartmentTrackOverride(department: string, track: TrackCode | null): boolean {
  const key = department.trim();
  if (!canEditAdmin() || !key) {
    return false;
  }
  departmentTrackOverrides.update((current) => {
    const next = { ...current };
    if (track) {
      next[key] = track;
    } else {
      delete next[key];
    }
    return next;
  });
  return true;
}

export function resetDepartmentTrackOverrides(): boolean {
  if (!canEditAdmin()) {
    return false;
  }
  departmentTrackOverrides.set({});
  return true;
}

export function setTrackWeights(next: TrackWeights): boolean {
  if (!canEditAdmin() || !weightsInRange(next)) {
    return false;
  }
  trackWeights.set(cloneWeights(next));
  return true;
}

export function setAlertRules(next: AlertRules): boolean {
  if (!canEditAdmin() || !Number.isFinite(next.overrunLimit) || next.overrunLimit <= 1 || next.overrunLimit > 5) {
    return false;
  }
  const hour = Number(next.digestHour);
  alertRules.set({
    deadline: next.deadline,
    overrun: next.overrun,
    overrunLimit: roundMd(next.overrunLimit),
    policyAlert: next.policyAlert ?? next.deadline,
    policyBreach: next.policyBreach ?? next.deadline,
    digestEnabled: next.digestEnabled === true,
    digestHour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9,
    digestWeekdaysOnly: next.digestWeekdaysOnly !== false,
    notifyDisputes: next.notifyDisputes !== false,
    notifyRubricChanges: next.notifyRubricChanges !== false,
    notifyQaBounce: next.notifyQaBounce !== false,
    onTimeTargetPct: normalizeOnTimeTargetPct(next.onTimeTargetPct),
  });
  return true;
}

export interface OpenProjectCatalogEntry {
  id: number;
  identifier: string;
  name: string;
  active: boolean;
  assignedTeamIds?: string[];
  gitRepoIds?: string[];
  gitRepoNames?: string[];
  gitRepoRoles?: Record<string, GitRepoRole>;
  activeTicketsCount?: number;
  totalTickets?: number;
  closedTicketsCount?: number;
  progressPercent?: number;
  sampleAssigneeIds?: string[];
  nextDueOn?: string | null;
}

export interface OpenProjectTypeCatalogEntry {
  id: number;
  name: string;
  color?: string;
  isMilestone?: boolean;
}

export interface OpenProjectStatusCatalogEntry {
  id: number;
  name: string;
  isClosed: boolean;
  color?: string;
}

import type {
  MasterGroup,
  MasterPriority,
  MasterRegistrySnapshot,
  MasterRole,
  MasterRolePermission,
  MasterStatus,
  MasterType,
} from '../../../shared/domain/master-registry';
import { hasModulePermission } from '../../../shared/domain/master-registry';
import type { DeploymentInfo } from '../../../shared/domain/deployment';
import type { RbacAction } from '../../../shared/domain/rbac';
import type { GitRepoRole } from '../../../shared/domain/git-repo-mapping';

export const openprojectProjectCatalog = signal<OpenProjectCatalogEntry[]>([]);
export const openprojectTypeCatalog = signal<OpenProjectTypeCatalogEntry[]>([]);
export const openprojectStatusCatalog = signal<OpenProjectStatusCatalogEntry[]>([]);
export const teamStagingMode = signal<'rd' | 'all'>('all');
/** เซิร์ฟเวอร์เปิดให้แก้ใบบน myProject จากที่นี่หรือไม่ (OPENPROJECT_WRITEBACK) */
export const openprojectWriteback = signal(false);
/** ชุดที่กำลังใช้ (UAT / ระบบจริง) และเลขเวอร์ชัน จาก APP_ENV กับ APP_VERSION */
export const deploymentInfo = signal<DeploymentInfo>({ env: '' });

export const masterGroups = signal<MasterGroup[]>([]);
export const masterTypes = signal<MasterType[]>([]);
export const masterStatuses = signal<MasterStatus[]>([]);
export const masterPriorities = signal<MasterPriority[]>([]);
export const masterRoles = signal<MasterRole[]>([]);

export const myGroupIds = signal<string[]>([]);
export const myGroupNames = signal<string[]>([]);
export const myMemberProjectIds = signal<number[]>([]);
export const myEffectivePermissions = signal<MasterRolePermission[]>([]);

export interface MyPermissionsBootstrapDto {
  groupIds: string[];
  groupNames: string[];
  memberProjectIds: number[];
  highestRoleAccess: AccessRole;
  modules: MasterRolePermission[];
}

export function applyMyPermissions(payload: MyPermissionsBootstrapDto | null | undefined): void {
  if (!payload) {
    myGroupIds.set([]);
    myGroupNames.set([]);
    myMemberProjectIds.set([]);
    myEffectivePermissions.set([]);
    return;
  }
  myGroupIds.set(payload.groupIds ?? []);
  myGroupNames.set(payload.groupNames ?? []);
  myMemberProjectIds.set(payload.memberProjectIds ?? []);
  myEffectivePermissions.set(payload.modules ?? []);
}

export function canModuleAction(moduleKey: string, action: RbacAction): boolean {
  if (actualRole() === 'admin' && effectiveRole() === 'admin') {
    return true;
  }
  const mods = myEffectivePermissions();
  if (mods.length === 0) {
    return false;
  }
  return hasModulePermission(mods, moduleKey, action);
}

export function applyMasterRegistrySnapshot(snapshot: MasterRegistrySnapshot | null | undefined): void {
  if (!snapshot) return;
  masterGroups.set(snapshot.groups ?? []);
  masterTypes.set(snapshot.types ?? []);
  masterStatuses.set(snapshot.statuses ?? []);
  masterPriorities.set(snapshot.priorities ?? []);
  masterRoles.set(snapshot.roles ?? []);
}

export function applyRemoteSettings(settings: {
  weeklyQuotas?: Record<string, number>;
  trackWeights?: TrackWeights;
  alertRules?: AlertRules;
  levelOverrides?: Record<string, string>;
  departmentTrackOverrides?: Record<string, string>;
  hoursPerMd?: number;
  openprojectProjectCatalog?: OpenProjectCatalogEntry[];
  openprojectTypeCatalog?: OpenProjectTypeCatalogEntry[];
  openprojectStatusCatalog?: OpenProjectStatusCatalogEntry[];
}): void {
  if (Array.isArray(settings.openprojectProjectCatalog)) {
    openprojectProjectCatalog.set(settings.openprojectProjectCatalog);
  }
  if (Array.isArray(settings.openprojectTypeCatalog)) {
    openprojectTypeCatalog.set(settings.openprojectTypeCatalog);
  }
  if (Array.isArray(settings.openprojectStatusCatalog)) {
    openprojectStatusCatalog.set(settings.openprojectStatusCatalog);
  }
  if (settings.weeklyQuotas) {
    weeklyQuotas.set({
      Senior: Number(settings.weeklyQuotas['Senior'] ?? WEEKLY_QUOTA.Senior),
      Mid: Number(settings.weeklyQuotas['Mid'] ?? WEEKLY_QUOTA.Mid),
      Junior: Number(settings.weeklyQuotas['Junior'] ?? WEEKLY_QUOTA.Junior),
      FirstMonth: Number(settings.weeklyQuotas['FirstMonth'] ?? WEEKLY_QUOTA.FirstMonth),
    });
  }
  if (settings.trackWeights) {
    trackWeights.set(cloneWeights(settings.trackWeights));
  }
  if (settings.alertRules) {
    alertRules.set({
      ...settings.alertRules,
      onTimeTargetPct: normalizeOnTimeTargetPct(settings.alertRules.onTimeTargetPct),
    });
  }
  if (settings.levelOverrides) {
    const next: Record<string, Level> = {};
    for (const [id, level] of Object.entries(settings.levelOverrides)) {
      if (LEVELS.includes(level as Level)) {
        next[id] = level as Level;
      }
    }
    levelOverrides.set(next);
  }
  if (settings.departmentTrackOverrides) {
    departmentTrackOverrides.set(normalizeDepartmentTrackOverrides(settings.departmentTrackOverrides));
  }
  if (typeof settings.hoursPerMd === 'number' && settings.hoursPerMd > 0) {
    hoursPerMd.set(settings.hoursPerMd);
  }
}

function weightsInRange(weights: TrackWeights): boolean {
  return Object.values(weights.implement).every(inRange) && Object.values(weights.research).every(inRange);
}

function inRange(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function cloneWeights(weights: TrackWeights): TrackWeights {
  return {
    implement: { ...weights.implement },
    research: { ...weights.research },
  };
}
