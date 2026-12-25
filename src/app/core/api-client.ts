import type { AccessChange, AccessPlan, DerivedAccess } from '../../../shared/domain/access-from-roles';
import { Injectable } from '@angular/core';
import { AccessRole, Department, Level, LiveTicketFields, Person, Team, Ticket, Track } from './models';
import type {
  OpEditableFieldsResponse,
  OpFieldEdits,
  OpFieldsSaveResponse,
  OpTypeExtraValues,
  OpTypeRequirementsResponse,
} from '../../../shared/domain/op-fields';
import type {
  TicketStatusChangeResponse,
  TicketStatusOptionsResponse,
  TimeEntryOptionsResponse,
} from '../../../shared/domain/ticket-writes';
import type {
  HeldTicketsResponse,
  TicketAssigneeResponse,
  TicketAssigneeSaveResponse,
} from '../../../shared/domain/ticket-owner';
import type {
  OpCreateFormResponse,
  OpCreateTicketRequest,
  OpCreateTicketResponse,
} from '../../../shared/domain/op-create';
import { RubricDefinition } from '../../../shared/domain/rubrics';
import { TeamVisibilityRule, VisibilityConfig } from '../../../shared/domain/team-visibility';
import type { PreflightReport } from '../../../shared/domain/multi-team';
import type { SyncHygieneStats } from '../../../shared/domain/sync-hygiene';
import type { TrackingGroup } from '../../../shared/domain/tracking-groups';
import {
  CreateTicketFromBranchPayload,
  GitBranchItem,
  PersonGitSummary,
  TeamGitMapping,
} from '../../../shared/domain/git-branch';
import { GitActivityHeatmapPayload, GitActivityRow } from '../../../shared/domain/gitlab-activity';
import { ProjectDetail, ProjectGitSummary } from '../../../shared/domain/project-detail';
import type { GitRepoRole } from '../../../shared/domain/git-repo-mapping';
import type { LateOpeningDecision } from '../../../shared/domain/late-opening';
import { KpiPeriodType } from './kpi-snapshot';
import { PersonScore, TrackWeights } from './scoring';
import { AlertRules, MyPermissionsBootstrapDto } from './admin-settings';
import { FeedbackKind, FeedbackStatus, UserFeedback } from '../../../shared/domain/feedback';
import { HolidaySyncResult, PublicHoliday } from '../../../shared/domain/holidays';
import {
  DataSourceInput,
  DataSourcePreset,
  DataSourceTestResult,
  DataSourceView,
  HrEmployeeMapping,
  LeaveSyncResult,
} from '../../../shared/domain/data-sources';
import type { AppNotification } from '../../../shared/domain/notifications';
import type {
  ProjectEditFormResponse,
  ProjectFieldEdits,
  ProjectOverviewResponse,
  ProjectSaveResponse,
} from '../../../shared/domain/project-overview';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly path: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function registerUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

/** true = ขออ่านข้อมูลแค่ทีมของตัวเอง (แอดมินนอกเมนูกลุ่มแอดมิน) — เซิร์ฟเวอร์ใช้กับคำขออ่านเท่านั้น */
let teamScopeProvider: (() => boolean) | null = null;

export function registerTeamScopeProvider(provider: (() => boolean) | null): void {
  teamScopeProvider = provider;
}

/** true = คำขออ่านตอนนี้ได้ข้อมูลแค่ทีมของตัวเอง */
export function readsHomeTeamOnly(): boolean {
  return !!teamScopeProvider?.();
}

/** bootstrap ต้องได้ข้อมูลเต็มเสมอ เพราะเมนูกลุ่มแอดมินใช้ชุดเดียวกัน */
function teamScopeHeaders(path: string, method: string | undefined): Record<string, string> {
  const verb = (method ?? 'GET').toUpperCase();
  if (verb !== 'GET' || path.startsWith('/api/bootstrap') || !readsHomeTeamOnly()) {
    return {};
  }
  return { 'X-Team-Scope': 'home' };
}

export interface AuditLogDto {
  id: number;
  actorId: string | null;
  actorName: string;
  action: string;
  target: string | null;
  detail: string;
  createdAt: string;
}

/** Query ร่วมกับเซิร์ฟเวอร์สำหรับลิสต์ที่แบ่งหน้า (มาตรฐานเดียวกับ Syncfusion custom binding) */
export interface ListQueryParams {
  q?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  dir?: 'asc' | 'desc';
  teamId?: string;
  assigneeId?: string;
  /** หลายผู้รับ — ส่งเป็น `assigneeIds=a,b` ว่าง = ไม่ส่ง (เซิร์ฟเวอร์ใช้ขอบเขตทีม) */
  assigneeIds?: string[];
  /** ขอบเขตทีมรวมใบที่ยังไม่มีเจ้าของในสายงานของทีม (ให้ตรงกับชิปของฮับ /work) */
  includeUnowned?: boolean;
  statusScope?: 'unclosed' | 'closed' | 'all';
  project?: string;
  opType?: string;
  priority?: string;
  fromDate?: string;
  toDate?: string;
  track?: string;
  /** โปรเจกต์/เอนทิตี active flag */
  active?: 'all' | 'active' | 'inactive';
  /** เฉพาะโปรเจกต์ที่ผู้ใช้ปัจจุบันเป็นสมาชิกหรือมีใบงาน */
  mine?: boolean;
  /** Syncfusion Excel filter predicates → JSON บนเซิร์ฟเวอร์ */
  filters?: { field: string; operator: string; value: string | number | boolean | null }[];
  from?: string;
  to?: string;
  personId?: string;
  format?: 'csv' | 'xlsx';
}

export interface ListPageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  /** Syncfusion custom binding shape */
  result?: T[];
  count?: number;
}

/** คำค้นจาก DataStateChange ของตาราง — ว่างเมื่อผู้ใช้ล้างช่องค้นหา */
export function gridStateSearch(state: { search?: { key?: string }[] }): string {
  return state.search?.find((item) => !!item.key?.trim())?.key?.trim() ?? '';
}

/** แปลง DataStateChange ของ Syncfusion Grid → ListQueryParams */
export function listQueryFromGridState(state: {
  skip?: number;
  take?: number;
  sorted?: { name?: string; direction?: string }[];
  search?: { key?: string }[];
}): ListQueryParams {
  const take = Math.max(1, Number(state.take) || 12);
  const skip = Math.max(0, Number(state.skip) || 0);
  const sorted = state.sorted?.[0];
  const searchKey = state.search?.find((s) => !!s.key?.trim())?.key?.trim();
  const dirRaw = (sorted?.direction ?? '').toLowerCase();
  return {
    page: Math.floor(skip / take) + 1,
    pageSize: take,
    sort: sorted?.name?.trim() || undefined,
    dir: dirRaw.startsWith('desc') ? 'desc' : 'asc',
    q: searchKey || undefined,
  };
}

type GridPredicateJson = {
  field?: string;
  operator?: string;
  value?: unknown;
  isComplex?: boolean;
  predicates?: GridPredicateJson[];
};

/**
 * Column filters of a remote grid as API predicates. `fieldMap` maps a grid column to its API
 * field; other columns are left out. Nested AND/OR groups are flattened: the API reads several
 * `equal` values on one field as any-of and everything else as all-of, which is what the menus send.
 */
export function gridFilterPredicates(
  where: unknown,
  fieldMap: Readonly<Record<string, string>>,
): NonNullable<ListQueryParams['filters']> {
  const out: NonNullable<ListQueryParams['filters']> = [];
  const walk = (node: GridPredicateJson | undefined): void => {
    if (!node || typeof node !== 'object') return;
    if (node.isComplex || Array.isArray(node.predicates)) {
      for (const child of node.predicates ?? []) walk(child);
      return;
    }
    const apiField = node.field ? fieldMap[node.field] : undefined;
    if (!apiField || !node.operator) return;
    const v = node.value;
    out.push({
      field: apiField,
      operator: node.operator,
      value: v === null || v === undefined ? null : typeof v === 'number' || typeof v === 'boolean' ? v : String(v),
    });
  };
  for (const node of Array.isArray(where) ? (where as GridPredicateJson[]) : []) walk(node);
  return out;
}

/** Grid column → API filter field, from the columns' `remoteFilter`. */
export function remoteFilterFieldMap(
  columns: readonly { field?: string; remoteFilter?: string }[],
): Record<string, string> {
  return Object.fromEntries(
    columns.filter((c) => c.field && c.remoteFilter).map((c) => [c.field!, c.remoteFilter!]),
  );
}

function toListQueryString(params?: ListQueryParams): string {
  if (!params) {
    return '';
  }
  const query = new URLSearchParams();
  if (params.q?.trim()) query.set('q', params.q.trim());
  if (params.page != null) query.set('page', String(params.page));
  if (params.pageSize != null) query.set('pageSize', String(params.pageSize));
  if (params.sort?.trim()) query.set('sort', params.sort.trim());
  if (params.dir) query.set('dir', params.dir);
  if (params.teamId?.trim()) query.set('teamId', params.teamId.trim());
  const assigneeIds = [
    ...new Set((params.assigneeIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0)),
  ];
  if (assigneeIds.length) {
    query.set('assigneeIds', assigneeIds.join(','));
  } else if (params.assigneeId?.trim()) {
    query.set('assigneeId', params.assigneeId.trim());
  }
  if (params.includeUnowned && !assigneeIds.length && !params.assigneeId?.trim()) query.set('includeUnowned', '1');
  if (params.statusScope?.trim()) query.set('statusScope', params.statusScope.trim());
  if (params.project?.trim()) query.set('project', params.project.trim());
  if (params.opType?.trim()) query.set('opType', params.opType.trim());
  if (params.priority?.trim()) query.set('priority', params.priority.trim());
  if (params.fromDate?.trim()) query.set('fromDate', params.fromDate.trim());
  if (params.toDate?.trim()) query.set('toDate', params.toDate.trim());
  if (params.track?.trim()) query.set('track', params.track.trim());
  if (params.active && params.active !== 'all') query.set('active', params.active);
  if (params.mine) query.set('mine', 'true');
  if (params.filters?.length) query.set('filters', JSON.stringify(params.filters));
  if (params.from?.trim()) query.set('from', params.from.trim());
  if (params.to?.trim()) query.set('to', params.to.trim());
  if (params.personId?.trim()) query.set('personId', params.personId.trim());
  if (params.format) query.set('format', params.format);
  const text = query.toString();
  return text ? `?${text}` : '';
}

export interface KpiSnapshotPeriodDto {
  periodType: KpiPeriodType;
  periodKey: string;
  capturedAt: string;
  rowCount: number;
}

/** Rubric maker-checker request (Enterprise P2 #15). */
export interface RubricChangeDto {
  id: number;
  rubricId: string;
  kind: 'create' | 'update';
  proposed: Record<string, any>;
  before: Record<string, any> | null;
  reason: string;
  effectiveFrom: string | null;
  status: 'pending' | 'approved' | 'applied' | 'rejected' | 'cancelled';
  proposedBy: string;
  proposedByName: string | null;
  proposedAt: string;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliedAt: string | null;
}

/** Server Score Ledger (Enterprise P0) */
export interface ScoreMetaDto {
  ok: boolean;
  formulaVersion: string;
  rubricVersion: string;
  ticketCount: number;
  staleCount: number;
  lastComputedAt: string | null;
}

export interface ScoreTotalDto {
  ticketId: string;
  assigneeId: string;
  total: number | null;
  formulaVersion: string;
  rubricVersion: string;
}

export interface ScoreHistoryDto {
  id: number;
  previousTotal: number | null;
  total: number | null;
  formulaVersion: string;
  rubricVersion: string;
  reason: string;
  recordedAt: string | null;
}

export interface ScoreRecomputeDto {
  ok: boolean;
  message?: string;
  formulaVersion?: string;
  rubricVersion?: string;
  tickets?: number;
  changed?: number;
  historyRows?: number;
  removed?: number;
}

export interface AccessLogEntryDto {
  at: string | null;
  actorId: string | null;
  actorName: string;
  action: string;
  detail: unknown;
}

export interface AuditVerifyDto {
  ok: boolean;
  rows: number;
  firstId: number | null;
  lastId: number | null;
  problems: { id: number; problem: string }[];
}

export interface RetentionRunDto {
  ok: boolean;
  audit: number;
  scoreHistory: number;
  syncRuns: number;
  feedback: number;
  skipped: string[];
}

export interface KpiSnapshotRowDto {
  personId: string;
  nickname: string;
  track: string;
  periodType: KpiPeriodType;
  periodKey: string;
  score: PersonScore;
  capturedAt: string;
  capturedBy: string | null;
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
  overdueTicketsCount?: number;
  progressPercent?: number;
  sampleAssigneeIds?: string[];
  nextDueOn?: string | null;
  membershipCount?: number;
}

export interface DiscoveredOpCustomFieldDto {
  key: string;
  name: string;
  type: string;
  sampleWpType?: string;
  options?: { id?: number; name: string }[];
}

export interface OpenProjectTypeCatalogDto {
  id: number;
  name: string;
  color?: string;
  isMilestone?: boolean;
}

export interface OpenProjectStatusCatalogDto {
  id: number;
  name: string;
  isClosed: boolean;
  color?: string;
}

export interface BootstrapSettings {
  weeklyQuotas: Record<string, number>;
  trackWeights: TrackWeights;
  alertRules: AlertRules;
  levelOverrides: Record<string, string>;
  departmentTrackOverrides?: Record<string, string>;
  hoursPerMd: number;
  openprojectMapping: unknown;
  openprojectProjectCatalog?: OpenProjectCatalogEntry[];
  openprojectTypeCatalog?: OpenProjectTypeCatalogDto[];
  openprojectStatusCatalog?: OpenProjectStatusCatalogDto[];
  scorecardCycles?: {
    cycles: import('../../../shared/domain/scorecard-cycle').ScorecardCycle[];
    activeCycleId: string | null;
  };
}

export interface BootstrapResponse {
  people: Person[];
  tickets: Ticket[];
  /** true เมื่อใบงานต้องโหลดต่อที่ /api/bootstrap/tickets */
  ticketsDeferred?: boolean;
  settings: BootstrapSettings | null;
  departments: Department[];
  teams: Team[];
  teamStaging?: 'rd' | 'all';
  /** false = ย้ายสถานะใบของ myProject จากที่นี่ไม่ได้ */
  openprojectWriteback?: boolean;
  deployment?: import('../../../shared/domain/deployment').DeploymentInfo;
  visibility?: VisibilityConfig | null;
  masterData?: import('../../../shared/domain/master-registry').MasterRegistrySnapshot | null;
  rubrics?: RubricDefinition[];
  effectiveAllowedTeams?: string[] | null;
  disputes?: import('./models').TicketDispute[];
  leaves?: import('./models').EmployeeLeave[];
  /** Active company holidays (working-day math). */
  holidays?: { date: string; name: string }[];
  stageLogs?: import('./models').TicketStageLog[];
  allocations?: import('./models').TicketAllocation[];
  auth: {
    authenticated: boolean;
    person: Person | null;
    access: AccessRole | null;
    effectiveAllowedTeams?: string[] | null;
    myPermissions?: MyPermissionsBootstrapDto | null;
    devLoginEnabled?: boolean;
    /** UAT only: sign-in with a user name and the shared test password. */
    testLoginEnabled?: boolean;
    /** Sign-in options the server offers (only sent before login). */
    ssoProviders?: { oidc: { label: string } | null };
  };
}

export interface OpenProjectGroupCatalogEntry {
  id: number;
  name: string;
  memberCount?: number;
}

export interface OpenProjectEnumerationCatalogEntry {
  id: number;
  name: string;
  type: string;
  active: boolean;
  color?: string;
}

export interface OpenProjectIntegration {
  configured: boolean;
  enabled: boolean;
  writeback: boolean;
  teamStaging: 'rd' | 'all';
  baseUrl: string;
  hasToken: boolean;
  /** A token is saved but cannot be decrypted with the server's current key. */
  tokenUnreadable?: boolean;
  mapping: Record<string, unknown>;
  projectCatalog: OpenProjectCatalogEntry[];
  typeCatalog?: { id: number; name: string; color?: string; isMilestone?: boolean }[];
  statusCatalog?: { id: number; name: string; isClosed: boolean; color?: string }[];
  customFieldCatalog?: DiscoveredOpCustomFieldDto[];
  enumerationCatalog?: OpenProjectEnumerationCatalogEntry[];
  groupCatalog?: OpenProjectGroupCatalogEntry[];
  rosterGroupIds?: number[];
  hoursPerMd: number;
  lastRuns: {
    id: string;
    status: string;
    started_at: string;
    finished_at: string | null;
    added: number;
    updated: number;
    unchanged: number;
    errors: unknown;
  }[];
  unmappedUsers: {
    opUserId: number;
    name: string;
    login: string | null;
    email: string | null;
  }[];
  people: { id: string; nickname: string; openprojectUserId: number | null }[];
}

export interface OpenProjectSyncAudit {
  source: 'live' | 'offline' | 'error';
  message?: string;
  teamStaging?: 'rd' | 'all';
  rosterGroupIds?: number[];
  users?: {
    opTotal: number;
    opLocked: number;
    peopleTotal: number;
    peopleActive: number;
    peopleLinked: number;
    activeNotInRoster: { id: string; nickname: string; openprojectUserId: number | null }[];
    inRosterMissingOrInactive: {
      opUserId: number;
      opName: string | null;
      personId: string | null;
      personActive: boolean;
      locked: boolean;
    }[];
  };
  groups?: { id: number; name: string; memberCount: number; selected: boolean }[];
  types?: { liveCount: number; catalogCount: number; unmapped: { id: number; name: string }[] };
  statuses?: { liveCount: number; catalogCount: number; unmapped: { id: number; name: string }[] };
  customFields?: {
    discoveredCount: number;
    mappedCount: number;
    mappedMissingInSchema: { semantic: string; key: string }[];
    importantCfStatus: { key: string; foundInSchema: boolean; schemaName: string | null }[];
  };
  enumerations?: {
    liveCount: number;
    catalogCount: number;
    items: { id: number; name: string; type: string; active: boolean }[];
  };
}

export interface SyncRunDto {
  id: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  added: number;
  updated: number;
  unchanged: number;
  errors: unknown;
}

export type {
  GitLabUsernameCheckResult,
  GitLabUsernameCheckRow,
  GitLabUsernameFixResult,
} from '../../../shared/domain/gitlab-username';

export interface GitLabIntegration {
  configured: boolean;
  enabled: boolean;
  baseUrl: string;
  projectIds: string[];
  hasToken: boolean;
  tokenUnreadable?: boolean;
  lastRuns: SyncRunDto[];
}

/** P22-3: where Teams alerts go. The webhook URL itself is never sent to the browser. */
/** A Teams message in the outbox (GET /api/ops/outbox). */
export interface OutboxMessage {
  id: number;
  source: string;
  status: 'pending' | 'sent' | 'dead';
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
  preview: string;
  teamId: string | null;
}

export type OutboxFilter = 'open' | 'pending' | 'dead' | 'sent';

export interface OutboxSummary {
  outbox: { pending: number; dead: number; sentLast24h: number; oldestPendingAt: string | null };
  webhooks7d: { processed: number; ignored: number; failed: number; received: number };
}

/** An inbound webhook delivery (GET /api/ops/webhooks). */
export interface WebhookDelivery {
  id: number;
  source: string;
  deliveryId: string;
  event: string | null;
  status: 'received' | 'processed' | 'ignored' | 'failed';
  error: string | null;
  receivedAt: string;
  processedAt: string | null;
}

export interface TeamsAlertRoutes {
  centralChannel: string;
  hasCentralWebhook: boolean;
  teams: { id: string; name: string; channel: string | null; hasWebhook: boolean }[];
  routes: {
    projectId: number;
    teamId: string;
    updatedBy: string | null;
    updatedAt: string;
    projectName: string;
    projectIdentifier: string;
  }[];
  projects: { id: number; identifier: string; name: string; active: boolean; assignedTeamIds: string[] }[];
}

export interface TeamsAlertDestination {
  destination: string;
  teamId: string | null;
  channel: string;
  count: number;
  sent?: boolean;
  queued?: boolean;
  error?: string;
}

export interface TeamsIntegration {
  configured: boolean;
  enabled: boolean;
  channel: string;
  hasWebhook: boolean;
  webhookUnreadable?: boolean;
  source: 'env' | 'db' | 'none';
  lastRuns: SyncRunDto[];
}

function extractErrorMessage(rawText: string, status: number, path: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return `${status} ${path}`;
  }
  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown; error?: unknown };
    if (Array.isArray(parsed.message)) {
      return parsed.message.map(String).join(', ');
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {
    // Plain text response
  }
  return trimmed;
}

/** Recent Git heatmap requests by URL (see getGitActivityHeatmap). */
const gitHeatmapInflight = new Map<string, { at: number; promise: Promise<GitActivityHeatmapPayload> }>();

async function api<T>(
  path: string,
  init: RequestInit = {},
  opts?: { timeoutMs?: number },
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? (path.includes('/sync') || path.includes('/discovery') ? 120_000 : 30_000);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal =
    init.signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([init.signal, timeoutSignal])
      : init.signal ?? timeoutSignal;

  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...teamScopeHeaders(path, init.method),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
    signal,
  });
  if (!response.ok) {
    if (
      response.status === 401 &&
      !path.startsWith('/api/bootstrap') &&
      !path.startsWith('/api/auth/')
    ) {
      unauthorizedHandler?.();
    }
    const text = await response.text();
    throw new ApiError(extractErrorMessage(text, response.status, path), response.status, path);
  }
  return (await response.json()) as T;
}

@Injectable({ providedIn: 'root' })
export class ApiClient {
  private inflightBootstrap: Promise<BootstrapResponse> | null = null;

  bootstrap(): Promise<BootstrapResponse> {
    if (!this.inflightBootstrap) {
      this.inflightBootstrap = api<BootstrapResponse>('/api/bootstrap').finally(() => {
        this.inflightBootstrap = null;
      });
    }
    return this.inflightBootstrap;
  }

  /** Full workspace slice, or only the changes since `updatedSince` (a previous `serverTime`). */
  bootstrapTickets(updatedSince?: string): Promise<{
    tickets: Ticket[];
    removedIds?: string[];
    source: string;
    mode?: 'full' | 'delta';
    count: number;
    truncated?: boolean;
    serverTime?: string;
  }> {
    const query = updatedSince ? `?updatedSince=${encodeURIComponent(updatedSince)}` : '';
    return api(`/api/bootstrap/tickets${query}`);
  }

  createWorkItem(ticket: Omit<Ticket, 'id'> & { id?: string }): Promise<{ ok: boolean; ticket?: Ticket }> {
    return api('/api/work-items', { method: 'POST', body: JSON.stringify({ ticket }) });
  }

  importWorkItems(tickets: readonly Ticket[]): Promise<{ ok: boolean; added: string[]; skipped: string[] }> {
    return api('/api/work-items/import', { method: 'POST', body: JSON.stringify({ tickets }) });
  }

  replaceWorkItem(
    ticket: Ticket,
  ): Promise<{ ok: boolean; ticket?: Ticket; message?: string; writebackDisabled?: boolean }> {
    return api(`/api/work-items/${encodeURIComponent(ticket.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ticket }),
    });
  }

  /** Lead/Admin กำหนดขนาดใบงาน (ยืนยันขนาดที่ระบบเสนอ) → sizeSource = 'lead' */
  setWorkItemSize(ticketId: string, size: string): Promise<{ ok: boolean; ticket?: Ticket; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/size`, {
      method: 'PATCH',
      body: JSON.stringify({ size }),
    });
  }

  /** หัวหน้ายืนยันว่าจะใช้วันส่งจริงของใบที่เปิดย้อนหลังวัดตรงเวลาหรือไม่ */
  decideLateOpening(
    ticketId: string,
    decision: LateOpeningDecision,
  ): Promise<{ ok: boolean; ticket?: Ticket; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/late-opening`, {
      method: 'PATCH',
      body: JSON.stringify({ decision }),
    });
  }

  /** Lead/Admin ยืนยัน Estimate MD ของใบงานเปิดที่ยังไม่มีชั่วโมงประมาณ → estimateSource = 'lead' */
  setWorkItemEstimate(ticketId: string, estimateMd: number): Promise<{ ok: boolean; ticket?: Ticket; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/estimate`, {
      method: 'PATCH',
      body: JSON.stringify({ estimateMd }),
    });
  }

  setQaReadiness(
    ticketId: string,
    stars: number,
  ): Promise<{ ok: boolean; ticket?: Ticket; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/qa-readiness`, {
      method: 'PATCH',
      body: JSON.stringify({ stars }),
    });
  }

  assignWorkItem(
    ticketId: string,
    assigneeId: string,
  ): Promise<{ ok: boolean; ticket?: Ticket; writebackError?: string; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ assigneeId }),
    });
  }

  /** Tickets the signed-in person holds to review or test while somebody else does the work. */
  /** The caller's own list, or that of a person whose page the caller may open. */
  getHeldTickets(personId?: string): Promise<HeldTicketsResponse> {
    return api(personId ? `/api/work-items/held?personId=${encodeURIComponent(personId)}` : '/api/work-items/held');
  }

  getTicketAssignee(ticketId: string): Promise<TicketAssigneeResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/assignee`);
  }

  changeTicketAssignee(ticketId: string, opUserId: number): Promise<TicketAssigneeSaveResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/assignee`, {
      method: 'POST',
      body: JSON.stringify({ opUserId }),
    });
  }

  /** Takes back an assignment the caller just made from the queue. */
  unassignWorkItem(
    ticketId: string,
    expectedAssigneeId: string,
  ): Promise<{ ok: boolean; ticket?: Ticket; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/unassign`, {
      method: 'POST',
      body: JSON.stringify({ expectedAssigneeId }),
    });
  }

  updateWorkItemDates(
    ticketId: string,
    dates: { startDate?: string | null; dueDate?: string | null },
  ): Promise<{ ok: boolean; ticket?: Ticket; writebackError?: string; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/dates`, {
      method: 'POST',
      body: JSON.stringify(dates),
    });
  }

  saveSettings(settings: Partial<BootstrapSettings>): Promise<{ ok: boolean }> {
    return api('/api/settings', { method: 'PUT', body: JSON.stringify({ settings }) });
  }

  listScorecardCycles(): Promise<{
    ok: boolean;
    cycles: import('../../../shared/domain/scorecard-cycle').ScorecardCycle[];
    activeCycleId: string | null;
  }> {
    return api('/api/scorecard-cycles');
  }

  createScorecardCycle(body: Record<string, unknown>): Promise<{
    ok: boolean;
    message?: string;
    cycle?: import('../../../shared/domain/scorecard-cycle').ScorecardCycle;
    cycles?: import('../../../shared/domain/scorecard-cycle').ScorecardCycle[];
    activeCycleId?: string | null;
  }> {
    return api('/api/scorecard-cycles', { method: 'POST', body: JSON.stringify(body) });
  }

  updateScorecardCycle(
    id: string,
    body: Record<string, unknown>,
  ): Promise<{
    ok: boolean;
    message?: string;
    cycle?: import('../../../shared/domain/scorecard-cycle').ScorecardCycle;
    cycles?: import('../../../shared/domain/scorecard-cycle').ScorecardCycle[];
    activeCycleId?: string | null;
  }> {
    return api(`/api/scorecard-cycles/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  activateScorecardCycle(id: string): Promise<{
    ok: boolean;
    message?: string;
    cycles?: import('../../../shared/domain/scorecard-cycle').ScorecardCycle[];
    activeCycleId?: string | null;
  }> {
    return api(`/api/scorecard-cycles/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
      body: '{}',
    });
  }

  deleteScorecardCycle(id: string): Promise<{
    ok: boolean;
    message?: string;
    cycles?: import('../../../shared/domain/scorecard-cycle').ScorecardCycle[];
    activeCycleId?: string | null;
  }> {
    return api(`/api/scorecard-cycles/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  /** Secret-free connection summary, readable by every role. */
  getIntegrationStatus(): Promise<import('../../../shared/domain/integration-status').IntegrationStatusSummary> {
    return api('/api/integrations/status');
  }

  getOpenProject(): Promise<OpenProjectIntegration> {
    return api('/api/integrations/openproject');
  }

  saveOpenProject(body: Record<string, unknown>): Promise<OpenProjectIntegration & { ok?: boolean; errors?: string[] }> {
    return api('/api/integrations/openproject', { method: 'PUT', body: JSON.stringify(body) });
  }

  syncOpenProject(): Promise<{
    ok: boolean;
    added: number;
    updated: number;
    unchanged: number;
    skipped?: number;
    errors: string[];
  }> {
    return api('/api/integrations/openproject/sync', { method: 'POST', body: '{}' });
  }

  reapplyOpenProjectAutoSla(): Promise<{
    ok: boolean;
    scanned: number;
    updated: number;
    skippedNative: number;
    message?: string;
  }> {
    return api('/api/integrations/openproject/reapply-auto-sla', { method: 'POST', body: '{}' });
  }

  syncOpenProjectUsers(): Promise<{
    ok: boolean;
    total: number;
    created: number;
    updated: number;
    linked: number;
    inGroup?: number;
    activated?: number;
    deactivated?: number;
    rosterGroupIds?: number[];
    errors?: string[];
  }> {
    return api('/api/integrations/openproject/sync-users', { method: 'POST', body: '{}' });
  }

  getOpenProjectSyncAudit(): Promise<OpenProjectSyncAudit> {
    return api('/api/integrations/openproject/sync-audit');
  }

  mapOpenProjectUser(personId: string, opUserId: number | null): Promise<OpenProjectIntegration> {
    return api('/api/integrations/openproject/user-map', {
      method: 'PUT',
      body: JSON.stringify({ personId, opUserId }),
    });
  }

  getGitLab(): Promise<GitLabIntegration> {
    return api('/api/integrations/gitlab');
  }

  saveGitLab(body: {
    baseUrl?: string;
    projectIds?: string[];
    token?: string;
    enabled?: boolean;
  }): Promise<GitLabIntegration> {
    return api('/api/integrations/gitlab', { method: 'PUT', body: JSON.stringify(body) });
  }

  syncGitLab(): Promise<{
    ok: boolean;
    message?: string;
    /** Who exists on GitLab, checked right after the sync (null when skipped). */
    peopleCheck?: import('../../../shared/domain/gitlab-username').GitLabUsernameCheckResult['counts'] | null;
    matched?: {
      sha: string;
      message: string;
      mergedAt: string;
      ticketId: string;
      reviewRounds: number;
      reopenCount: number;
      reviewBefore: number | null;
      reviewAfter: number | null;
      mrLink?: string;
    }[];
    unmatched?: {
      sha: string;
      message: string;
      mergedAt: string;
      ticketId: string;
    }[];
    updated?: number;
    errors?: string[];
  }> {
    return api('/api/integrations/gitlab/sync', { method: 'POST', body: '{}' });
  }

  /** Admin: which stored GitLab usernames do not exist on GitLab (+ suggestions). */
  /** GitLab link status of every active person, from the last check (no GitLab call). */
  gitlabLinkStatuses(): Promise<{
    checkedAt: string | null;
    items: import('../../../shared/domain/gitlab-username').GitLabLinkStatusItem[];
  }> {
    return api('/api/people/gitlab-status');
  }

  checkGitLabUsernames(): Promise<import('../../../shared/domain/gitlab-username').GitLabUsernameCheckResult> {
    return api('/api/integrations/gitlab/username-check', {}, { timeoutMs: 120_000 });
  }

  /** Admin: set suggested / clear not-found GitLab usernames (all-or-nothing, audited). */
  fixGitLabUsernames(
    items: import('../../../shared/domain/gitlab-username').GitLabUsernameFixItem[],
  ): Promise<import('../../../shared/domain/gitlab-username').GitLabUsernameFixResult> {
    return api('/api/integrations/gitlab/username-fix', { method: 'POST', body: JSON.stringify({ items }) }, { timeoutMs: 60_000 });
  }

  getSyncBlocklist(): Promise<{
    ok: boolean;
    blocklist: import('../../../shared/domain/sync-blocklist').SyncBlocklistEntry[];
    archivedTickets: import('../../../shared/domain/sync-blocklist').ArchivedTicketRow[];
    sources: { openproject: boolean; gitlab: boolean };
  }> {
    return api('/api/sync/blocklist');
  }

  toggleSyncSource(source: 'openproject' | 'gitlab', enabled: boolean): Promise<{
    ok: boolean;
    sources: { openproject: boolean; gitlab: boolean };
  }> {
    return api('/api/sync/sources', { method: 'PUT', body: JSON.stringify({ source, enabled }) });
  }

  archiveTicket(ticketId: string, reason?: string): Promise<{ ok: boolean; message?: string }> {
    return api('/api/sync/archive/ticket', { method: 'POST', body: JSON.stringify({ ticketId, reason }) });
  }

  restoreTicket(ticketId: string): Promise<{ ok: boolean; message?: string }> {
    return api('/api/sync/restore/ticket', { method: 'POST', body: JSON.stringify({ ticketId }) });
  }

  purgeTicket(ticketId: string, confirmation: string): Promise<{ ok: boolean; message?: string }> {
    return api('/api/sync/purge/ticket', { method: 'POST', body: JSON.stringify({ ticketId, confirmation }) });
  }

  archiveProject(projectKey: string, reason?: string): Promise<{ ok: boolean; message?: string }> {
    return api('/api/sync/archive/project', { method: 'POST', body: JSON.stringify({ projectKey, reason }) });
  }

  restoreProject(projectKey: string): Promise<{ ok: boolean; message?: string }> {
    return api('/api/sync/restore/project', { method: 'POST', body: JSON.stringify({ projectKey }) });
  }

  getTeams(): Promise<TeamsIntegration> {
    return api('/api/integrations/teams');
  }

  saveTeams(body: {
    channel?: string;
    webhookUrl?: string;
    enabled?: boolean;
  }): Promise<TeamsIntegration> {
    return api('/api/integrations/teams', { method: 'PUT', body: JSON.stringify(body) });
  }

  sendTeams(body: {
    channel?: string;
    deadline?: boolean;
    overrun?: boolean;
    /** @deprecated use policyAlert / policyBreach */
    policySla?: boolean;
    policyAlert?: boolean;
    policyBreach?: boolean;
    dryRun?: boolean;
  }): Promise<{
    ok: boolean;
    sent: boolean;
    queued?: boolean;
    count?: number;
    message?: string;
    messages?: {
      kind: 'deadline' | 'overrun' | 'policy-alert' | 'policy-breach';
      ticketId: string;
      text: string;
      destination?: string;
      teamId?: string | null;
      channel?: string;
    }[];
    destinations?: TeamsAlertDestination[];
  }> {
    return api('/api/integrations/teams/send', { method: 'POST', body: JSON.stringify(body) });
  }

  getOutboxSummary(): Promise<OutboxSummary> {
    return api('/api/ops/outbox/summary');
  }

  listOutbox(status: OutboxFilter = 'open'): Promise<{ messages: OutboxMessage[] }> {
    return api(`/api/ops/outbox?status=${status}`);
  }

  retryOutboxMessage(id: number): Promise<{ ok: boolean }> {
    return api(`/api/ops/outbox/${id}/retry`, { method: 'POST' });
  }

  retryDeadOutbox(): Promise<{ ok: boolean; requeued: number }> {
    return api('/api/ops/outbox/retry-dead', { method: 'POST' });
  }

  listWebhookDeliveries(): Promise<{ deliveries: WebhookDelivery[] }> {
    return api('/api/ops/webhooks');
  }

  getTeamsAlertRoutes(): Promise<TeamsAlertRoutes> {
    return api('/api/integrations/teams/routes');
  }

  saveTeamAlertTarget(
    teamId: string,
    body: { webhookUrl?: string; channel?: string; clearWebhook?: boolean },
  ): Promise<TeamsAlertRoutes> {
    return api(`/api/integrations/teams/routes/team/${encodeURIComponent(teamId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  saveProjectAlertRoute(projectId: number, teamId: string | null): Promise<TeamsAlertRoutes> {
    return api(`/api/integrations/teams/routes/project/${projectId}`, {
      method: 'PUT',
      body: JSON.stringify({ teamId }),
    });
  }

  /** The signed-in person's bell (P22-3). */
  listNotifications(limit = 50): Promise<{ items: AppNotification[]; unread: number }> {
    return api(`/api/notifications?limit=${limit}`);
  }

  markNotificationsRead(body: { ids: number[] } | { all: true }): Promise<{ ok: boolean; updated: number }> {
    return api('/api/notifications/read', { method: 'POST', body: JSON.stringify(body) });
  }

  getAlertReads(): Promise<{ keys: string[] }> {
    return api('/api/notifications/alert-reads');
  }

  markAlertsRead(keys: string[]): Promise<{ ok: boolean; added: number }> {
    return api('/api/notifications/alert-reads', { method: 'POST', body: JSON.stringify({ keys }) });
  }

  listKpiSnapshotPeriods(): Promise<{ periods: KpiSnapshotPeriodDto[] }> {
    return api('/api/kpi-snapshots/periods');
  }

  listKpiSnapshots(
    periodType: KpiPeriodType,
    periodKey: string,
  ): Promise<{ ok: boolean; rows: KpiSnapshotRowDto[]; message?: string }> {
    const query = new URLSearchParams({ periodType, periodKey });
    return api(`/api/kpi-snapshots?${query.toString()}`);
  }

  captureKpiSnapshot(
    periodType: KpiPeriodType,
    periodKey: string,
    /** Admin only: replace the stored scores of a locked period, with the reason. */
    replaceReason?: string,
  ): Promise<{ ok: boolean; count?: number; message?: string; locked?: boolean }> {
    return api('/api/kpi-snapshots/capture', {
      method: 'POST',
      body: JSON.stringify({
        periodType,
        periodKey,
        ...(replaceReason ? { replace: true, reason: replaceReason } : {}),
      }),
    });
  }

  authMe(): Promise<{
    authenticated: boolean;
    person: Person | null;
    access: AccessRole | null;
  }> {
    return api('/api/auth/me');
  }

  createUserFeedback(body: {
    kind: FeedbackKind;
    message: string;
    route: string;
  }): Promise<{ ok: boolean; feedback: UserFeedback }> {
    return api('/api/feedback', { method: 'POST', body: JSON.stringify(body) });
  }

  listUserFeedback(): Promise<{ feedback: UserFeedback[] }> {
    return api('/api/feedback');
  }

  updateUserFeedbackStatus(
    id: string,
    status: FeedbackStatus,
  ): Promise<{ ok: boolean; feedback: UserFeedback }> {
    return api(`/api/feedback/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  listHolidays(range: { start?: string; end?: string } = {}): Promise<{
    ok: boolean;
    holidays: PublicHoliday[];
    hrplusConfigured: boolean;
  }> {
    const qs = new URLSearchParams();
    if (range.start) qs.set('start', range.start);
    if (range.end) qs.set('end', range.end);
    const query = qs.toString();
    return api(`/api/holidays${query ? `?${query}` : ''}`);
  }

  createHoliday(body: {
    date: string;
    nameTh: string;
    nameEn?: string;
    note?: string;
    active?: boolean;
  }): Promise<{ ok: boolean; holiday: PublicHoliday }> {
    return api('/api/holidays', { method: 'POST', body: JSON.stringify(body) });
  }

  updateHoliday(
    date: string,
    body: { nameTh?: string; nameEn?: string; note?: string; active?: boolean },
  ): Promise<{ ok: boolean; holiday: PublicHoliday }> {
    return api(`/api/holidays/${encodeURIComponent(date)}`, { method: 'PATCH', body: JSON.stringify(body) });
  }

  deleteHoliday(date: string): Promise<{ ok: boolean }> {
    return api(`/api/holidays/${encodeURIComponent(date)}`, { method: 'DELETE' });
  }

  syncHolidaysFromHrPlus(year: number): Promise<{ ok: boolean; result: HolidaySyncResult }> {
    return api('/api/holidays/sync', { method: 'POST', body: JSON.stringify({ year }) });
  }

  listDataSources(): Promise<{
    ok: boolean;
    sources: DataSourceView[];
    presets: DataSourcePreset[];
    employees: HrEmployeeMapping[];
    envHolidayFallback: boolean;
  }> {
    return api('/api/data-sources');
  }

  createDataSource(body: DataSourceInput): Promise<{ ok: boolean; source: DataSourceView }> {
    return api('/api/data-sources', { method: 'POST', body: JSON.stringify(body) });
  }

  updateDataSource(id: string, body: Partial<DataSourceInput>): Promise<{ ok: boolean; source: DataSourceView }> {
    return api(`/api/data-sources/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
  }

  deleteDataSource(id: string): Promise<{ ok: boolean }> {
    return api(`/api/data-sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  testDataSource(id: string): Promise<{ ok: boolean; result: DataSourceTestResult }> {
    return api(`/api/data-sources/${encodeURIComponent(id)}/test`, { method: 'POST', body: '{}' });
  }

  syncDataSource(
    id: string,
    range?: { start: string; end: string },
  ): Promise<
    | { ok: boolean; kind: 'holidays'; result: HolidaySyncResult }
    | { ok: boolean; kind: 'leaves'; result: LeaveSyncResult }
  > {
    return api(`/api/data-sources/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
      body: JSON.stringify(range ?? {}),
    });
  }

  mapHrEmployee(
    employeeId: string,
    personId: string | null,
  ): Promise<{ ok: boolean; leaveDays: number; employees: HrEmployeeMapping[] }> {
    return api(`/api/data-sources/employees/${encodeURIComponent(employeeId)}`, {
      method: 'PUT',
      body: JSON.stringify({ personId }),
    });
  }

  devLogin(personId: string): Promise<{ ok: boolean; person?: Person; access?: AccessRole; message?: string }> {
    return api('/api/auth/dev', { method: 'POST', body: JSON.stringify({ personId }) });
  }

  testLogin(personId: string, password: string): Promise<{ ok: boolean; message?: string }> {
    return api('/api/auth/test', { method: 'POST', body: JSON.stringify({ personId, password }) });
  }

  logout(): Promise<{ ok: boolean }> {
    return api('/api/auth/logout', { method: 'POST', body: '{}' });
  }

  updatePersonAccess(
    personId: string,
    body: {
      access?: AccessRole;
      level?: Level;
      track?: Track;
      teamId?: string | null;
      active?: boolean;
      gitlabUsername?: string | null;
      openprojectUserId?: number | null;
      managerId?: string | null;
      allowedTeams?: string[];
      /** 'myproject' = drop the manual override and follow myProject roles again. */
      accessSource?: 'manual' | 'myproject';
    },
  ): Promise<{ ok: boolean; person?: Person; message?: string }> {
    return api(`/api/org/people/${encodeURIComponent(personId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  /** Admin: who would change if app access followed myProject roles. */
  getAccessFromRoles(): Promise<{ enabled: boolean } & AccessPlan> {
    return api('/api/master-data/access-from-roles');
  }

  setAccessFromRolesEnabled(enabled: boolean): Promise<{ ok: boolean; enabled: boolean }> {
    return api('/api/master-data/access-from-roles/settings', { method: 'PUT', body: JSON.stringify({ enabled }) });
  }

  applyAccessFromRoles(personIds?: string[]): Promise<{ ok: boolean; changed: number; changes: AccessChange[] }> {
    return api('/api/master-data/access-from-roles/apply', {
      method: 'POST',
      body: JSON.stringify(personIds ? { personIds } : {}),
    });
  }

  getPersonAccessFromRoles(personId: string): Promise<{
    ok: boolean;
    accessSource?: 'manual' | 'myproject';
    current?: AccessRole;
    derived?: DerivedAccess;
    message?: string;
  }> {
    return api(`/api/org/people/${encodeURIComponent(personId)}/access-from-roles`);
  }

  getRbacMatrix(): Promise<{
    matrix: import('../../../shared/domain/rbac').RbacRolePermission[];
    modules: import('../../../shared/domain/rbac').RbacModuleDef[];
  }> {
    return api('/api/rbac/matrix');
  }

  updateRbacMatrix(
    matrix: import('../../../shared/domain/rbac').RbacRolePermission[],
  ): Promise<{
    ok: boolean;
    matrix: import('../../../shared/domain/rbac').RbacRolePermission[];
  }> {
    return api('/api/rbac/matrix', {
      method: 'PUT',
      body: JSON.stringify({ matrix }),
    });
  }

  getOrgStructure(): Promise<{
    company: {
      name: string;
      workHoursPerDay: number;
      workDaysPerWeek: number;
      standardQuota: Record<string, number>;
      headquarters: string;
    };
    departments: Department[];
    teams: Team[];
    peopleCount: number;
    activePeopleCount: number;
  }> {
    return api('/api/org/structure');
  }

  createOrUpdateDepartment(dept: {
    id: string;
    name: string;
  }): Promise<{ ok: boolean; department?: Department; message?: string }> {
    return api('/api/org/departments', {
      method: 'POST',
      body: JSON.stringify(dept),
    });
  }

  createOrUpdateTeam(team: {
    id: string;
    departmentId: string;
    name: string;
    leadId?: string | null;
  }): Promise<{ ok: boolean; team?: Team; message?: string }> {
    return api('/api/org/teams', {
      method: 'POST',
      body: JSON.stringify(team),
    });
  }

  /** กลุ่มผู้ใช้จาก myProject สำหรับตัวกรอง「เลือกคน」 (สมาชิกเฉพาะคนที่เห็นได้อยู่แล้ว) */
  getTrackingGroups(): Promise<{ ok: boolean; groups: TrackingGroup[] }> {
    return api('/api/org/tracking-groups');
  }

  getVisibility(): Promise<VisibilityConfig> {
    return api<VisibilityConfig>('/api/org/visibility');
  }

  updateVisibilityMatrix(matrix: TeamVisibilityRule[]): Promise<{ ok: boolean; matrix: TeamVisibilityRule[] }> {
    return api('/api/org/visibility/matrix', {
      method: 'PUT',
      body: JSON.stringify({ matrix }),
    });
  }

  updateUserAllowedTeams(userId: string, allowedTeams: string[]): Promise<{ ok: boolean; allowedTeams: string[] }> {
    return api(`/api/org/visibility/user/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ allowedTeams }),
    });
  }

  getProjects(params?: ListQueryParams): Promise<
    ListPageResult<OpenProjectCatalogEntry> & {
      projects: OpenProjectCatalogEntry[];
      summary?: {
        totalProjects: number;
        activeProjects: number;
        totalActiveTickets: number;
        totalOverdueTickets?: number;
        unassignedTeamsCount: number;
      };
    }
  > {
    return api(`/api/org/projects${toListQueryString(params)}`);
  }

  getProjectDetail(
    id: string | number,
  ): Promise<{
    ok: boolean;
    project: ProjectDetail;
    myProjectAccess?: import('../../../shared/domain/master-registry').EffectivePersonPermissionsSnapshot | null;
    message?: string;
  }> {
    return api(`/api/org/projects/${encodeURIComponent(String(id))}`);
  }

  getProjectOpOverview(id: string | number): Promise<ProjectOverviewResponse> {
    return api(`/api/org/projects/${encodeURIComponent(String(id))}/op-overview`);
  }

  getProjectOpEditForm(id: string | number): Promise<ProjectEditFormResponse> {
    return api(`/api/org/projects/${encodeURIComponent(String(id))}/op-edit-form`);
  }

  saveProjectOpFields(id: string | number, edits: ProjectFieldEdits, dryRun: boolean): Promise<ProjectSaveResponse> {
    return api(`/api/org/projects/${encodeURIComponent(String(id))}/op-fields`, {
      method: 'PATCH',
      body: JSON.stringify({ edits, dryRun }),
    });
  }

  getProjectGitSummary(id: string | number): Promise<{ ok: boolean; summary: ProjectGitSummary; message?: string }> {
    return api(`/api/org/projects/${encodeURIComponent(String(id))}/git-summary`);
  }

  updateProject(
    id: string | number,
    patch: {
      active?: boolean;
      assignedTeamIds?: string[];
      gitRepoIds?: string[];
      gitRepoNames?: string[];
      gitRepoRoles?: Record<string, GitRepoRole>;
    },
  ): Promise<{ ok: boolean; project?: OpenProjectCatalogEntry; message?: string }> {
    return api(`/api/org/projects/${encodeURIComponent(String(id))}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }

  syncProjects(): Promise<{ ok: boolean; total: number; projects: OpenProjectCatalogEntry[]; message?: string }> {
    return api('/api/org/projects/sync', {
      method: 'POST',
      body: '{}',
    });
  }

  getProjectMemberships(
    projectId: string | number,
  ): Promise<{
    ok: boolean;
    projectId: number;
    memberships: import('../../../shared/domain/master-registry').ProjectMembership[];
  }> {
    return api(`/api/org/projects/${encodeURIComponent(String(projectId))}/memberships`);
  }

  syncProjectMemberships(projectId: string | number): Promise<{
    ok: boolean;
    projectId?: number;
    synced?: number;
    removed?: number;
    memberships?: import('../../../shared/domain/master-registry').ProjectMembership[];
    message?: string;
  }> {
    return api(`/api/org/projects/${encodeURIComponent(String(projectId))}/memberships/sync`, {
      method: 'POST',
      body: '{}',
    });
  }

  saveProjectMembership(
    projectId: string | number,
    payload: {
      principalType: import('../../../shared/domain/master-registry').ProjectMembershipPrincipalType;
      personId?: string | null;
      groupId?: string | null;
      roleIds: string[];
    },
    membershipId?: string,
  ): Promise<{
    ok: boolean;
    membership: import('../../../shared/domain/master-registry').ProjectMembership;
    memberships: import('../../../shared/domain/master-registry').ProjectMembership[];
  }> {
    const base = `/api/org/projects/${encodeURIComponent(String(projectId))}/memberships`;
    return api(membershipId ? `${base}/${encodeURIComponent(membershipId)}` : base, {
      method: membershipId ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  }

  deleteProjectMembership(
    projectId: string | number,
    membershipId: string,
  ): Promise<{
    ok: boolean;
    memberships: import('../../../shared/domain/master-registry').ProjectMembership[];
  }> {
    return api(
      `/api/org/projects/${encodeURIComponent(String(projectId))}/memberships/${encodeURIComponent(membershipId)}`,
      { method: 'DELETE' },
    );
  }

  syncAllProjectMemberships(projectId?: string | number): Promise<{
    ok: boolean;
    projectsSynced?: number;
    totalMemberships?: number;
    errors?: string[];
    /** People whose access changed because following myProject roles is on. */
    accessChanged?: number;
    message?: string;
  }> {
    return api(
      '/api/master-data/sync-project-memberships',
      {
        method: 'POST',
        body: JSON.stringify(projectId != null ? { projectId } : {}),
      },
      { timeoutMs: 120_000 },
    );
  }

  getGitBranches(params?: {
    personId?: string;
    unmatchedOnly?: boolean;
    teamId?: string;
    status?: string;
  }): Promise<{ branches: GitBranchItem[] }> {
    const q = new URLSearchParams();
    if (params?.personId) q.set('personId', params.personId);
    if (params?.unmatchedOnly) q.set('unmatchedOnly', 'true');
    if (params?.teamId) q.set('teamId', params.teamId);
    if (params?.status) q.set('status', params.status);
    const qs = q.toString();
    return api(`/api/integrations/gitlab/branches${qs ? '?' + qs : ''}`);
  }

  syncGitBranches(): Promise<{ ok: boolean; totalBranches: number; unmatchedCount: number; message?: string }> {
    return api('/api/integrations/gitlab/sync-branches', {
      method: 'POST',
      body: '{}',
    });
  }

  createTicketFromBranch(
    payload: CreateTicketFromBranchPayload,
  ): Promise<{ ok: boolean; ticketId?: string; subject?: string; branchId?: number; message?: string }> {
    return api('/api/integrations/openproject/create-from-branch', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  createBranchFromTicket(payload: {
    ticketId: string;
    gitlabProjectIds: (string | number)[];
    branchName?: string;
    /** Empty → each repo's default branch. */
    ref?: string;
    allowUnmappedRepo?: boolean;
  }): Promise<{
    ok: boolean;
    partial?: boolean;
    source?: 'live' | 'offline';
    branchName?: string;
    webUrl?: string | null;
    ref?: string;
    message?: string;
    unmappedRepoIds?: string[];
    results?: {
      repoId: string;
      repoName: string;
      status: 'created' | 'exists' | 'failed';
      ref: string;
      webUrl: string | null;
      message?: string;
    }[];
  }> {
    return api('/api/integrations/gitlab/create-branch-from-ticket', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getGitActivityHeatmap(params: {
    scope: 'self' | 'team';
    teamId?: string;
    days?: number;
    /** Pull fresh data from GitLab now instead of the stored copy. */
    refresh?: boolean;
  }): Promise<GitActivityHeatmapPayload> {
    const query = new URLSearchParams();
    query.set('scope', params.scope);
    if (params.teamId) query.set('teamId', params.teamId);
    if (params.days != null) query.set('days', String(params.days));
    if (params.refresh) query.set('refresh', '1');
    const url = `/api/integrations/gitlab/activity-heatmap?${query.toString()}`;
    // The aside summary and the heatmap tab ask for the same payload at once: share one request.
    if (!params.refresh) {
      const hit = gitHeatmapInflight.get(url);
      if (hit && Date.now() - hit.at < 30_000) return hit.promise;
    }
    const promise = api<GitActivityHeatmapPayload>(url, {}, { timeoutMs: 90_000 });
    const key = url.replace('&refresh=1', '');
    gitHeatmapInflight.set(key, { at: Date.now(), promise });
    promise.catch(() => gitHeatmapInflight.delete(key));
    return promise;
  }

  getPersonGitSummary(
    personId: string,
    params?: { ticketId?: string; days?: number },
  ): Promise<{
    summary: PersonGitSummary;
    events: GitActivityRow[];
    source: 'live' | 'offline';
    message?: string;
    /** GitLab sends only so many events: days before this one (YYYY-MM-DD) may be incomplete. */
    historyFrom?: string;
  }> {
    const query = new URLSearchParams();
    if (params?.ticketId) query.set('ticketId', params.ticketId);
    if (params?.days != null) query.set('days', String(params.days));
    const qs = query.toString();
    return api(
      `/api/integrations/gitlab/person/${encodeURIComponent(personId)}${qs ? `?${qs}` : ''}`,
    );
  }

  getTeamGitMappings(): Promise<{ mappings: TeamGitMapping[] }> {
    return api('/api/org/teams/git-mappings');
  }

  saveTeamGitMappings(teamId: string, projects: { id: number; name: string }[]): Promise<{ ok: boolean }> {
    return api('/api/org/teams/git-mappings', {
      method: 'PUT',
      body: JSON.stringify({ teamId, projects }),
    });
  }

  getScoreMeta(): Promise<ScoreMetaDto> {
    return api('/api/scores/meta');
  }

  getScoreTotals(): Promise<{ ok: boolean; formulaVersion: string; totals: ScoreTotalDto[] }> {
    return api('/api/scores/totals');
  }

  /** Person scores computed on the server (same formula, window and rubrics as the web app). */
  getPeopleScores(): Promise<{
    ok: boolean;
    formulaVersion: string;
    rubricVersion: string;
    ticketCount: number;
    truncated: boolean;
    people: { personId: string; score: PersonScore }[];
  }> {
    return api('/api/scores/people', {}, { timeoutMs: 60_000 });
  }

  /** Closed tickets in the score window (since 1 January) for these people (all visible when empty). */
  getCockpitClosedTickets(assigneeIds: readonly string[]): Promise<{
    ok: boolean;
    closedSince: string;
    truncated: boolean;
    tickets: Ticket[];
  }> {
    const query = assigneeIds.length ? `?assigneeIds=${encodeURIComponent(assigneeIds.join(','))}` : '';
    return api(`/api/cockpit/closed-tickets${query}`, {}, { timeoutMs: 60_000 });
  }

  getScoreHistory(ticketId: string): Promise<{ ok: boolean; ticketId: string; history: ScoreHistoryDto[] }> {
    return api(`/api/scores/history/${encodeURIComponent(ticketId)}`);
  }

  recomputeScores(): Promise<ScoreRecomputeDto> {
    return api('/api/scores/recompute', { method: 'POST' }, { timeoutMs: 120_000 });
  }

  getAccessLog(personId?: string): Promise<{ ok: boolean; personId: string; entries: AccessLogEntryDto[] }> {
    const query = personId ? `?personId=${encodeURIComponent(personId)}` : '';
    return api(`/api/privacy/access-log${query}`);
  }

  exportMyData(): Promise<Record<string, unknown>> {
    return api('/api/privacy/me/export', {}, { timeoutMs: 60_000 });
  }

  /** Any signed-in role: configured retention in days (0 = no automatic purge). */
  getRetentionPolicy(): Promise<{ ok: boolean; retentionDays: number; auditDays: number }> {
    return api('/api/privacy/retention');
  }

  /** Any signed-in role: last HR leave sync (no endpoint URLs, tokens or source names). */
  getLeaveSyncStatus(): Promise<{
    ok: boolean;
    lastSyncAt: string | null;
    sourceCount: number;
    lastStatus: 'ok' | 'error' | null;
    unmappedPeople?: number;
    hrEmployeeCodes?: number;
  }> {
    return api('/api/data-sources/leaves/sync-status');
  }

  runRetention(): Promise<RetentionRunDto> {
    return api('/api/privacy/retention/run', { method: 'POST' }, { timeoutMs: 120_000 });
  }

  verifyAuditChain(): Promise<AuditVerifyDto> {
    return api('/api/governance/audit/verify', {}, { timeoutMs: 120_000 });
  }

  getAuditLogs(params?: ListQueryParams): Promise<ListPageResult<AuditLogDto> & { logs: AuditLogDto[] }> {
    return api(`/api/org/audit-logs${toListQueryString(params)}`);
  }

  listWorkItems(params?: ListQueryParams): Promise<ListPageResult<Ticket> & { tickets: Ticket[] }> {
    return api(`/api/work-items${toListQueryString(params)}`);
  }

  /** Choices for a column filter menu: distinct values of `field` in the same slice as the list. */
  workItemFilterValues(params: ListQueryParams, field: string): Promise<{ field: string; values: string[] }> {
    const qs = toListQueryString({ ...params, page: undefined, pageSize: undefined, sort: undefined, dir: undefined });
    const sep = qs ? '&' : '?';
    return api(`/api/work-items/filter-values${qs}${sep}field=${encodeURIComponent(field)}`);
  }

  /** ดาวน์โหลด CSV จากเซิร์ฟเวอร์ (ฟิลเตอร์เดียวกับ list) */
  async exportWorkItems(params?: ListQueryParams): Promise<Blob> {
    const path = `/api/work-items/export${toListQueryString(params)}`;
    const res = await fetch(path, {
      credentials: 'include',
      headers: { Accept: 'text/csv', ...teamScopeHeaders(path, 'GET') },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || `ส่งออกใบงานไม่สำเร็จ (${res.status})`);
    }
    return res.blob();
  }

  listPeople(params?: ListQueryParams): Promise<
    ListPageResult<Person> & { people: Person[]; result?: Person[]; count?: number }
  > {
    return api(`/api/org/people${toListQueryString(params)}`);
  }

  listTimeEntries(params?: ListQueryParams): Promise<
    ListPageResult<{
      id: number | string;
      personId: string;
      nickname: string;
      spentOn: string;
      hours: number;
      ticketId: string | null;
      comment: string;
    }> & { source?: string; from?: string; to?: string }
  > {
    return api(`/api/time-entries${toListQueryString(params)}`);
  }

  getHandoffSla(): Promise<any> {
    return api('/api/v2/work/handoff-sla');
  }

  pingHandoff(ticketId: string, target?: string, message?: string): Promise<{ ok: boolean; message: string }> {
    return api(`/api/v2/work/handoff-ping/${encodeURIComponent(ticketId)}`, {
      method: 'POST',
      body: JSON.stringify({ target, message }),
    });
  }

  getQualityAudit(): Promise<any> {
    return api('/api/v2/quality/audit');
  }

  saveAllocations(ticketId: string, allocations: any[]): Promise<any> {
    return api(`/api/v2/tickets/${encodeURIComponent(ticketId)}/allocations`, {
      method: 'PATCH',
      body: JSON.stringify({ allocations }),
    });
  }

  getTimeAudit(): Promise<any> {
    return api('/api/v2/analytics/time-audit');
  }

  getDisputes(params?: ListQueryParams): Promise<any> {
    return api(`/api/v2/disputes${toListQueryString(params)}`);
  }

  createDispute(body: {
    ticketId: string;
    requestedFlag: string;
    reason: string;
    evidenceUrl?: string;
    opinionStars: number;
  }): Promise<any> {
    return api('/api/v2/disputes', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  resolveDispute(id: string, status: 'APPROVED' | 'REJECTED', comment?: string): Promise<any> {
    return api(`/api/v2/disputes/${encodeURIComponent(id)}/resolve`, {
      method: 'PATCH',
      body: JSON.stringify({ status, comment }),
    });
  }

  /** Freeze checklist and per-person preview, computed on the server from the tickets a freeze uses. */
  getKpiPreflight(
    periodType: KpiPeriodType,
    periodKey: string,
  ): Promise<{ ok: boolean; report: PreflightReport & { hygiene: SyncHygieneStats }; locked: { capturedAt: string; capturedBy: string | null } | null }> {
    const query = `periodType=${periodType}&periodKey=${encodeURIComponent(periodKey)}`;
    return api(`/api/kpi-snapshots/preflight?${query}`, {}, { timeoutMs: 60_000 });
  }

  getLeaves(params?: ListQueryParams): Promise<
    ListPageResult<import('./models').EmployeeLeave> & {
      ok: boolean;
      leaves: import('./models').EmployeeLeave[];
    }
  > {
    return api(`/api/v2/leaves${toListQueryString(params)}`);
  }

  createLeave(body: Omit<import('./models').EmployeeLeave, 'id'> & { id?: string }): Promise<{
    ok: boolean;
    leave?: import('./models').EmployeeLeave;
  }> {
    return api('/api/v2/leaves', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  deleteLeave(id: string): Promise<{ ok: boolean }> {
    return api(`/api/v2/leaves/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  detectWip(assigneeId: string, excludeTicketId?: string): Promise<{ ok: boolean; activeTickets: Ticket[] }> {
    return api('/api/work-items/md-mandate/detect-wip', {
      method: 'POST',
      body: JSON.stringify({ assigneeId, excludeTicketId }),
    });
  }

  shiftForMdMandate(body: {
    mdTicketId: string;
    targetTicketIds: string[];
    shiftDays: number;
  }): Promise<{ ok: boolean; updatedTickets: Ticket[]; shiftDays: number; message?: string }> {
    return api('/api/work-items/md-mandate/shift', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  getRubrics(): Promise<{ rubrics: any[]; approvalRequired?: boolean }> {
    return api('/api/rubrics');
  }

  /** Maker-checker: open rubric change requests (or a given status). */
  listRubricChanges(status: 'open' | 'pending' | 'applied' | 'rejected' | 'cancelled' = 'open'): Promise<{
    ok: boolean;
    approvalRequired: boolean;
    changes: RubricChangeDto[];
  }> {
    return api(`/api/rubrics/changes?status=${status}`);
  }

  approveRubricChange(id: number, note?: string): Promise<{ ok: boolean; request: RubricChangeDto }> {
    return api(`/api/rubrics/changes/${id}/approve`, { method: 'POST', body: JSON.stringify({ note }) });
  }

  rejectRubricChange(id: number, note?: string): Promise<{ ok: boolean; request: RubricChangeDto }> {
    return api(`/api/rubrics/changes/${id}/reject`, { method: 'POST', body: JSON.stringify({ note }) });
  }

  cancelRubricChange(id: number): Promise<{ ok: boolean; request: RubricChangeDto }> {
    return api(`/api/rubrics/changes/${id}/cancel`, { method: 'POST', body: '{}' });
  }

  createRubric(data: any): Promise<{ ok: boolean; rubric?: any; pending?: boolean; request?: RubricChangeDto }> {
    return api('/api/rubrics', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  updateRubric(rubricId: string, patch: any): Promise<{ ok: boolean; rubric?: any; pending?: boolean; request?: RubricChangeDto }> {
    return api(`/api/rubrics/${encodeURIComponent(rubricId)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }

  getAiCoachSummary(personId: string, prompt?: string): Promise<{ ok: boolean; summary: string; provider: string }> {
    return api('/api/ai/coach-summary', {
      method: 'POST',
      body: JSON.stringify({ personId, prompt }),
    });
  }

  getAiStatus(): Promise<AiStatusResponse> {
    return api('/api/ai/status');
  }

  chatWithAi(body: {
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    track?: string;
  }): Promise<AiChatResponse> {
    return api('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  generateAiBriefing(body: {
    period?: 'daily' | 'weekly';
    channel?: string;
    sendToTeams?: boolean;
  }): Promise<AiBriefingResponse> {
    return api('/api/ai/briefing', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  recommendAiAssignees(body: {
    ticketId?: string;
    title?: string;
    module?: string;
    track?: string;
    estimateMd?: number;
  }): Promise<AiRecommendAssigneesResponse> {
    return api('/api/ai/recommend-assignees', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  draftTicketFromBranchAi(body: {
    branchName: string;
    projectName?: string;
    lastCommitTitle?: string;
    authorName?: string;
  }): Promise<AiBranchDraftResponse> {
    return api('/api/ai/draft-ticket-from-branch', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  estimateEffortAi(body: {
    title: string;
    module?: string;
    track?: string;
    type?: string;
    currentEstimateMd?: number;
  }): Promise<AiEffortEstimateResponse> {
    return api('/api/ai/estimate-effort', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  disputeCopilotAi(body: {
    mode: 'draft' | 'review';
    ticketId: string;
    rawText?: string;
    requestedFlag?: string;
    disputeReason?: string;
  }): Promise<AiDisputeCopilotResponse> {
    return api('/api/ai/dispute-copilot', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  resumeTicket(ticketId: string): Promise<{ ok: boolean; ticket: Ticket; message?: string }> {
    return api('/api/work-items/md-mandate/resume', {
      method: 'POST',
      body: JSON.stringify({ ticketId }),
    });
  }

  liveSearchWorkItems(q: string): Promise<{
    source: 'live' | 'offline';
    local: {
      id: string;
      title: string;
      status: string;
      assigneeId: string;
      opId: number | null;
      source: string;
    }[];
    live: { id: string; opId: number; title: string; status: string; updatedAt: string | null }[];
    writeback: boolean;
    message?: string;
  }> {
    const query = new URLSearchParams({ q });
    return api(`/api/work-items/live-search?${query.toString()}`);
  }

  getWorkItemDetail(ticketId: string): Promise<TicketDetailResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/detail`);
  }

  getOpFields(ticketId: string): Promise<OpEditableFieldsResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/op-fields`);
  }

  saveOpFields(
    ticketId: string,
    edits: OpFieldEdits,
    dryRun = false,
    extraFields?: OpTypeExtraValues,
  ): Promise<OpFieldsSaveResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/op-fields`, {
      method: 'PATCH',
      body: JSON.stringify(extraFields ? { edits, dryRun, extraFields } : { edits, dryRun }),
    });
  }

  getOpTypeRequirements(ticketId: string, typeId: number): Promise<OpTypeRequirementsResponse> {
    return api(
      `/api/work-items/${encodeURIComponent(ticketId)}/op-fields/type-requirements?typeId=${encodeURIComponent(String(typeId))}`,
    );
  }

  getOpCreateForm(projectId: string | number, typeId: number | null): Promise<OpCreateFormResponse> {
    return api('/api/integrations/openproject/create-form', {
      method: 'POST',
      body: JSON.stringify({ projectId, typeId }),
    });
  }

  createOpTicket(payload: OpCreateTicketRequest): Promise<OpCreateTicketResponse> {
    return api('/api/integrations/openproject/create-ticket', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /** Statuses this person may move the ticket to on myProject. */
  getOpStatusOptions(ticketId: string): Promise<TicketStatusOptionsResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/op-status`);
  }

  changeOpStatus(ticketId: string, statusId: number): Promise<TicketStatusChangeResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/op-status`, {
      method: 'POST',
      body: JSON.stringify({ statusId }),
    });
  }

  getTimeEntryOptions(ticketId: string): Promise<TimeEntryOptionsResponse> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/time-entry-options`);
  }

  createTimeEntry(
    ticketId: string,
    body: { hours: number; spentOn: string; comment?: string; activityId?: number },
  ): Promise<{ ok: boolean; writebackDisabled?: boolean; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/time-entries`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  postWorkItemComment(
    ticketId: string,
    comment: string,
  ): Promise<{ ok: boolean; writebackDisabled?: boolean; message?: string }> {
    return api(`/api/work-items/${encodeURIComponent(ticketId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ comment }),
    });
  }

  /** `withGit: false` skips the slow GitLab activity dots (fast first paint). */
  /** `personId`: only that person's hours, for anyone whose page the caller may open. */
  getTeamTime(from?: string, to?: string, withGit = true, personId?: string): Promise<TeamTimeResponse> {
    const query = new URLSearchParams();
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    if (!withGit) query.set('git', '0');
    if (personId) query.set('personId', personId);
    const qs = query.toString();
    return api(`/api/team-time${qs ? `?${qs}` : ''}`);
  }

  getOpenMrs(assignedToMe = false, teamId?: string): Promise<{
    source: 'live' | 'offline';
    items: OpenMrItem[];
    errors?: string[];
    message?: string;
  }> {
    const query = new URLSearchParams();
    if (assignedToMe) query.set('assignedToMe', '1');
    if (teamId) query.set('teamId', teamId);
    const qs = query.toString();
    return api(`/api/integrations/gitlab/open-mrs${qs ? `?${qs}` : ''}`);
  }

  discoverOpenProject(): Promise<{
    source: 'live' | 'offline' | 'error';
    projects: { id: string; name: string; identifier: string; active: boolean }[];
    statuses: { id: number; name: string; isClosed: boolean }[];
    types: { id: number; name: string; isMilestone: boolean }[];
    groups?: OpenProjectGroupCatalogEntry[];
    enumerations?: OpenProjectEnumerationCatalogEntry[];
    customFields?: DiscoveredOpCustomFieldDto[];
    rosterGroupIds?: number[];
    message?: string;
  }> {
    return api('/api/integrations/openproject/discovery', { method: 'POST', body: '{}' });
  }

  discoverOpenProjectFields(): Promise<{
    ok: boolean;
    fields: DiscoveredOpCustomFieldDto[];
    suggested: Record<string, string>;
    message?: string;
  }> {
    return api('/api/integrations/openproject/discover-fields', { method: 'POST', body: '{}' });
  }

  listGitLabProjects(): Promise<{
    source: 'live' | 'offline' | 'error';
    projects: { id: string; name: string; path: string; webUrl: string }[];
    message?: string;
  }> {
    return api('/api/integrations/gitlab/projects');
  }

  getMasterData(
    includeInactive = false,
  ): Promise<{ ok: boolean } & import('../../../shared/domain/master-registry').MasterRegistrySnapshot> {
    const qs = includeInactive ? '?includeInactive=1' : '';
    return api(`/api/master-data${qs}`);
  }

  syncMasterDataFromOpenProject(): Promise<{
    ok: boolean;
    message?: string;
    counts?: {
      groups: number;
      groupMembers: number;
      types: number;
      statuses: number;
      priorities: number;
      roles: number;
    };
  } & Partial<import('../../../shared/domain/master-registry').MasterRegistrySnapshot>> {
    return api('/api/master-data/sync-from-openproject', { method: 'POST', body: '{}' });
  }

  saveMasterGroup(body: {
    id?: string;
    name: string;
    description?: string;
    teamId?: string | null;
    active?: boolean;
    sortOrder?: number;
  }): Promise<{ ok: boolean; group: import('../../../shared/domain/master-registry').MasterGroup }> {
    const path = body.id ? `/api/master-data/groups/${encodeURIComponent(body.id)}` : '/api/master-data/groups';
    return api(path, { method: body.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  }

  setMasterGroupMembers(
    groupId: string,
    personIds: readonly string[],
  ): Promise<{ ok: boolean; groupId: string; memberIds: string[] }> {
    return api(`/api/master-data/groups/${encodeURIComponent(groupId)}/members`, {
      method: 'PUT',
      body: JSON.stringify({ personIds }),
    });
  }

  deleteMasterGroup(id: string): Promise<{ ok: boolean }> {
    return api(`/api/master-data/groups/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  saveMasterType(body: {
    id?: string;
    name: string;
    color?: string | null;
    isMilestone?: boolean;
    scoringCategory: import('./models').TicketType;
    defaultTrack?: import('./models').Track | null;
    active?: boolean;
    sortOrder?: number;
  }): Promise<{ ok: boolean; type: import('../../../shared/domain/master-registry').MasterType }> {
    const path = body.id ? `/api/master-data/types/${encodeURIComponent(body.id)}` : '/api/master-data/types';
    return api(path, { method: body.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  }

  deleteMasterType(id: string): Promise<{ ok: boolean }> {
    return api(`/api/master-data/types/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  saveMasterStatus(body: {
    id?: string;
    name: string;
    color?: string | null;
    isClosed?: boolean;
    stageBucket: import('./models').WorkflowStatus;
    isFairCutoff?: boolean;
    isReopenTrigger?: boolean;
    active?: boolean;
    sortOrder?: number;
  }): Promise<{ ok: boolean; status: import('../../../shared/domain/master-registry').MasterStatus }> {
    const path = body.id ? `/api/master-data/statuses/${encodeURIComponent(body.id)}` : '/api/master-data/statuses';
    return api(path, { method: body.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  }

  deleteMasterStatus(id: string): Promise<{ ok: boolean }> {
    return api(`/api/master-data/statuses/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  saveMasterPriority(body: {
    id?: string;
    name: string;
    color?: string | null;
    rankOrder?: number;
    isDefault?: boolean;
    active?: boolean;
  }): Promise<{ ok: boolean; priority: import('../../../shared/domain/master-registry').MasterPriority }> {
    const path = body.id
      ? `/api/master-data/priorities/${encodeURIComponent(body.id)}`
      : '/api/master-data/priorities';
    return api(path, { method: body.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  }

  deleteMasterPriority(id: string): Promise<{ ok: boolean }> {
    return api(`/api/master-data/priorities/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  saveMasterRole(body: {
    id?: string;
    name: string;
    code?: string | null;
    baseAccess: AccessRole;
    description?: string;
    active?: boolean;
    sortOrder?: number;
  }): Promise<{ ok: boolean; role: import('../../../shared/domain/master-registry').MasterRole }> {
    const path = body.id ? `/api/master-data/roles/${encodeURIComponent(body.id)}` : '/api/master-data/roles';
    return api(path, { method: body.id ? 'PUT' : 'POST', body: JSON.stringify(body) });
  }

  deleteMasterRole(id: string): Promise<{ ok: boolean }> {
    return api(`/api/master-data/roles/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  getMasterRolePermissions(roleId: string): Promise<{
    ok: boolean;
    role: import('../../../shared/domain/master-registry').MasterRole;
    permissions: import('../../../shared/domain/master-registry').MasterRolePermission[];
  }> {
    return api(`/api/master-data/roles/${encodeURIComponent(roleId)}/permissions`);
  }

  saveMasterRolePermissions(
    roleId: string,
    permissions: import('../../../shared/domain/master-registry').MasterRolePermission[],
  ): Promise<{
    ok: boolean;
    roleId: string;
    permissions: import('../../../shared/domain/master-registry').MasterRolePermission[];
  }> {
    return api(`/api/master-data/roles/${encodeURIComponent(roleId)}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ permissions }),
    });
  }

  resetMasterRolePermissions(roleId: string): Promise<{
    ok: boolean;
    role: import('../../../shared/domain/master-registry').MasterRole;
    permissions: import('../../../shared/domain/master-registry').MasterRolePermission[];
  }> {
    return api(`/api/master-data/roles/${encodeURIComponent(roleId)}/permissions`, {
      method: 'DELETE',
    });
  }

  getEffectivePermissions(params?: {
    personId?: string;
    projectId?: number | null;
  }): Promise<
    { ok: boolean } & import('../../../shared/domain/master-registry').EffectivePersonPermissionsSnapshot
  > {
    const query = new URLSearchParams();
    if (params?.personId) query.set('personId', params.personId);
    if (params?.projectId != null) query.set('projectId', String(params.projectId));
    const qs = query.toString();
    return api(`/api/master-data/effective-permissions${qs ? `?${qs}` : ''}`);
  }
}

export interface TicketAttachmentDto {
  id: number;
  fileName: string;
  fileSize: number;
  contentType: string;
  downloadUrl: string;
  previewUrl?: string;
  downloadProxyUrl?: string;
  previewKind?: 'image' | 'pdf' | 'text' | 'video' | 'audio' | 'none';
}

export interface TicketInlineImageDto {
  id: number;
  fileName: string;
  previewUrl: string;
  downloadProxyUrl: string;
}

export interface TicketDetailResponse {
  ok: boolean;
  message?: string;
  source: 'live' | 'offline';
  writeback: boolean;
  ticket?: Ticket;
  /** Fields read from myProject just now; null when they could not be read. */
  live?: LiveTicketFields | null;
  /** Whether `ticket` has what myProject has now; false when it could not be read or the sync skips it. */
  ticketIsCurrent?: boolean;
  lastSyncedAt?: string | null;
  /** Urgent tickets that interrupted this one, and work this one interrupted. No title = the reader may not open it. */
  interrupts?: { by: { id: string; title: string | null }[]; of: { id: string; title: string | null }[] };
  scores?: {
    week: number;
    accuracy: number;
    review: number;
    reopen: number;
    total: number | null;
  };
  description?: string;
  descriptionImages?: TicketInlineImageDto[];
  authorName?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  projectTitle?: string | null;
  relations?: {
    id: number;
    type: string;
    fromTitle: string;
    toTitle: string;
    fromId: number | null;
    toId: number | null;
  }[];
  attachments?: TicketAttachmentDto[];
  watchers?: { id: number; name: string }[];
  timeEntries?: {
    id: number;
    spentOn: string;
    hours: number;
    userTitle: string;
    comment: string;
  }[];
  activities?: {
    createdAt: string;
    text: string;
    userTitle?: string;
    inlineImages?: TicketInlineImageDto[];
  }[];
  mrs?: {
    iid: number;
    projectId: string;
    title: string;
    webUrl: string;
    state: string;
    ciStatus: string;
    commitSpan: { firstCommitOn: string | null; lastCommitOn: string | null; commitCount: number };
    unresolvedThreads: number;
    reviewRounds: number;
    reviewers: string[];
  }[];
  branches?: {
    id: number;
    projectId: number;
    projectName: string;
    branchName: string;
    authorUsername: string | null;
    personId: string | null;
    personName: string | null;
    ticketId: string | null;
    webUrl: string | null;
    lastCommitSha: string | null;
    lastCommitTitle: string | null;
    lastCommitAt: string | null;
    status: 'active' | 'merged' | 'closed';
  }[];
  opUrl?: string | null;
  errors?: string[];
}

export interface TeamTimeResponse {
  source: 'live' | 'offline';
  from: string;
  to: string;
  days: string[];
  hoursPerDayTarget: number;
  writeback: boolean;
  rows: {
    personId: string;
    nickname: string;
    openprojectUserId: number | null;
    gitlabUsername: string | null;
    days: { date: string; hours: number; ticketIds: string[]; hasGitlabActivity: boolean }[];
    totalHours: number;
  }[];
  errors?: string[];
}

export interface OpenMrItem {
  projectId: string;
  iid: number;
  title: string;
  webUrl: string;
  author: string;
  reviewers: string[];
  ticketId: string;
  ageHours: number;
  ciStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiStatusResponse {
  ok: boolean;
  provider: 'gemini' | 'rule-based';
  model: string;
  voiceSupported: boolean;
  teamsConfigured: boolean;
}

export interface AiChatResponse {
  ok: boolean;
  reply: string;
  provider: 'gemini' | 'rule-based';
  suggestions: string[];
  ticketIds: string[];
  generatedAt: string;
}

export interface AiBriefingResponse {
  ok: boolean;
  briefing: string;
  provider: 'gemini' | 'rule-based';
  period: 'daily' | 'weekly';
  sent: boolean;
  teamsMessage?: string;
  metrics: {
    peopleCount: number;
    openCount: number;
    closedCount: number;
    closedMd: number;
    openMd: number;
    avgScore: number | null;
    alertCount: number;
    blockedCount: number;
    mdDirectCount: number;
    reopenTotal: number;
    freePeopleCount: number;
  };
  generatedAt: string;
}

export interface AssigneeRecommendation {
  personId: string;
  name: string;
  track: string;
  level: string;
  matchScore: number;
  breakdown: {
    skillScore: number;
    capacityScore: number;
    wipScore: number;
    qualityScore: number;
  };
  freeMd: number;
  quota: number;
  openMd: number;
  wipCount: number;
  moduleHistoryCount: number;
  avgScore: number | null;
  reasons: string[];
}

export interface AiRecommendAssigneesResponse {
  ok: boolean;
  ticketId: string;
  provider: 'skill-match';
  recommendations: AssigneeRecommendation[];
}

export interface BranchTicketDraft {
  subject: string;
  module: string;
  track: string;
  type: string;
  size: string;
  estimateMd: number;
  reasoning: string;
}

export interface AiBranchDraftResponse {
  ok: boolean;
  provider: 'gemini' | 'rule-based';
  draft: BranchTicketDraft;
}

export interface SimilarTicketMatch {
  id: string;
  title: string;
  module: string;
  estimateMd: number;
  actualMd: number;
  size: string;
  similarityPct: number;
}

export interface AiEffortEstimateResponse {
  ok: boolean;
  provider: 'similarity';
  recommendedMd: number;
  size: string;
  minMd: number;
  maxMd: number;
  confidence: 'high' | 'medium' | 'low';
  warning: string | null;
  reasoning: string;
  similarTickets: SimilarTicketMatch[];
}

export interface AiDisputeCopilotResponse {
  ok: boolean;
  mode: 'draft' | 'review';
  provider: 'gemini' | 'rule-based';
  suggestedFlag: 'BLK' | 'ENV' | 'REQ';
  polishedReason: string;
  summary: string;
  verdict: 'APPROVE_LIKELY' | 'NEEDS_EVIDENCE' | 'REVIEW_CAREFULLY';
  evidencePoints: string[];
}
