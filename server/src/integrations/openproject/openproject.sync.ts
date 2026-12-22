import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AccessRole, Level, Person, WorkflowStatus } from '../../../../shared/domain/models';
import {
  buildMasterMapperRules,
  pickAllowedOpStatus,
  type OpStatusCandidate,
} from '../../../../shared/domain/master-registry';
import { WEEKLY_QUOTA } from '../../../../shared/domain/scoring';
import {
  mapDepartmentToTeam,
  normalizeOpenProjectAvatarUrl,
  resolveSyncUserActive,
  teamLabelForId,
} from '../../../../shared/domain/op-team-staging';
import { stableStringify } from '../../../../shared/domain/score-ledger';
import { autoResumeOnDelivery, todayInBangkok, workflowStatusOf } from '../../../../shared/domain/workflow';
import { isQaBounce } from '../../../../shared/domain/notifications';
import { NotificationsService, QaBounce } from '../../notifications/notifications.service';
import { sendOpsAlert } from '../../common/ops-alert';
import { listRubrics } from '../../data/rubrics.repo';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { Db } from '../../db/db.service';
import {
  listPeople,
  personByOpUserMap,
  upsertDepartment,
  upsertOpUserSeen,
  upsertPerson,
  upsertTeam,
} from '../../data/people.repo';
import { applyAccessFromMyProject, setOpAdminFlags } from '../../data/access-from-myproject.repo';
import {
  connectionToken,
  getConnection,
  getSettings,
  saveSettings,
  updateSettingsTransactional,
} from '../../data/settings.repo';
import {
  finishSyncRun,
  getWorkItemByOpId,
  lastSuccessfulSync,
  listSyncRuns,
  markStaleSyncRunsFailed,
  startSyncRun,
  upsertWorkItem,
} from '../../data/work-items.repo';
import { getBlockedExternalIds, getSyncSourcesEnabled } from '../../data/sync-blocklist.repo';
import {
  getMasterRegistrySnapshot,
  syncMasterRegistryFromOpenProject,
  upsertOpGroupsWithMembers,
} from '../../data/master-registry.repo';
import type {
  OpEditableFieldView,
  OpFieldEdits,
  OpFieldsSaveResponse,
  OpTypeExtraValues,
  OpTypeRequirementsResponse,
} from '../../../../shared/domain/op-fields';
import { OpenProjectClient } from './openproject.client';
import {
  buildCustomFieldPatch,
  describeEditableFields,
  formValidationMessages,
  principalFieldLinks,
  principalOptions,
  type OpFormSchema,
} from './op-field-edit';
import {
  buildProjectOverview,
  buildProjectPatch,
  projectEditFields,
  projectUserOptionsHref,
  type OpProjectRaw,
} from './project-overview';
import type {
  ProjectEditField,
  ProjectEditFormResponse,
  ProjectFieldEdits,
  ProjectOverviewResponse,
  ProjectSaveResponse,
} from '../../../../shared/domain/project-overview';
import { allowedStatusIdsFromSchema } from './op-status';
import { cronIntervalMs, incrementalSince, isSyncStale } from './sync-window';
import type {
  OpCreateSlaContext,
  OpCreateTicketRequest,
  OpCreateTicketResponse,
} from '../../../../shared/domain/op-create';
import { autoCreateSlaDates } from '../../../../shared/domain/op-create';
import {
  buildCreateBody,
  createFormValidationMessages,
  describeCreateForm,
  describeMissingRequiredFields,
  extraFieldsPatch,
  type OpCreateFormInfo,
} from './op-create';
import {
  idFromHref,
  isoDurationToHours,
  mapWorkPackage,
  OpLink,
  OpWorkPackage,
  ticketIdFor,
} from './openproject.mapper';

export interface SyncResult {
  runId: number;
  status: 'success' | 'failed';
  added: number;
  updated: number;
  unchanged: number;
  errors: string[];
}

/** ตรวจ job title ว่าเป็นหัวหน้าทีม (ทุกสาย ไม่จำกัด R&D) */
function jobTitleLooksLikeLead(roleTitle: string | null | undefined): boolean {
  const t = (roleTitle ?? '').toLowerCase();
  if (!t) return false;
  return (
    t.includes('lead') ||
    t.includes('หัวหน้า') ||
    t.includes('manager') ||
    t.includes('ผู้จัดการ') ||
    t.includes('team lead') ||
    t.includes('tech lead')
  );
}

function plannedMdForLevel(
  level: Level,
  weeklyQuotas: Partial<Record<Level, number>> | undefined,
): number {
  const fromSettings = weeklyQuotas?.[level];
  if (typeof fromSettings === 'number' && Number.isFinite(fromSettings) && fromSettings > 0) {
    return fromSettings;
  }
  return WEEKLY_QUOTA[level] ?? WEEKLY_QUOTA.Mid;
}

/** Watchdog cadence for missed sync ticks, and the delay before the first check after boot. */
const SYNC_WATCHDOG_CRON = '*/5 * * * *';
const SYNC_BOOT_CHECK_MS = 60_000;

@Injectable()
export class OpenProjectSyncService implements OnModuleInit {
  private readonly log = new Logger(OpenProjectSyncService.name);
  private running = false;

  /** True while a sync run holds the lock in this process. */
  isRunning(): boolean {
    return this.running;
  }
  private syncIntervalMs = cronIntervalMs('*/15 * * * *');

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly schedulerRegistry: SchedulerRegistry,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const recovered = await markStaleSyncRunsFailed(this.db, 30);
      if (recovered > 0) {
        this.log.warn(`Recovered ${recovered} stale OpenProject sync_runs stuck in 'running' state`);
      }
    } catch (err) {
      this.log.warn(`Skipped stale sync_runs recovery: ${err instanceof Error ? err.message : err}`);
    }
    if (!jobsEnabled(this.config)) {
      this.log.log(`OpenProject scheduled sync not registered (APP_ROLE=${this.config.appRole}; the worker runs it)`);
      return;
    }
    const expr = this.config.openproject.cron.trim();
    if (!expr) {
      this.log.log('OpenProject scheduled sync disabled (OPENPROJECT_SYNC_CRON empty)');
      return;
    }
    try {
      const job = new CronJob(expr, () => {
        void this.scheduledSync();
      });
      this.schedulerRegistry.addCronJob('openproject-sync', job);
      job.start();
      this.log.log(`OpenProject scheduled sync registered: ${expr}`);
    } catch (error) {
      this.log.warn(
        `Invalid OPENPROJECT_SYNC_CRON "${expr}": ${error instanceof Error ? error.message : error}`,
      );
      return;
    }

    // Watchdog: a tick can be lost (restart right on the boundary, a paused host); start a
    // catch-up run when no sync started within one interval plus grace.
    this.syncIntervalMs = cronIntervalMs(expr);
    const watchdog = new CronJob(SYNC_WATCHDOG_CRON, () => {
      void this.catchUpIfStale('watchdog');
    });
    this.schedulerRegistry.addCronJob('openproject-sync-watchdog', watchdog);
    watchdog.start();
    const bootCheck = setTimeout(() => void this.catchUpIfStale('boot'), SYNC_BOOT_CHECK_MS);
    bootCheck.unref?.();
  }

  /**
   * Run a scheduled sync now when no run (of any outcome) started within the interval:
   * the tick itself went missing. Failed runs are left to the next tick, not retried here.
   */
  async catchUpIfStale(reason: 'watchdog' | 'boot'): Promise<boolean> {
    if (this.running || !this.config.openproject.cron.trim()) {
      return false;
    }
    try {
      const [last] = await listSyncRuns(this.db, 'openproject', 1);
      if (!isSyncStale(last?.started_at ?? null, new Date(), this.syncIntervalMs)) {
        return false;
      }
      this.log.warn(
        `OpenProject sync tick missed (last run started ${String(last?.started_at ?? 'never')}); catch-up run (${reason})`,
      );
    } catch (error) {
      this.log.warn(`sync watchdog check failed: ${error instanceof Error ? error.message : error}`);
      return false;
    }
    await this.scheduledSync();
    return true;
  }

  async scheduledSync(): Promise<void> {
    if (!this.config.openproject.cron.trim()) {
      return;
    }
    this.log.log('OpenProject scheduled sync tick');
    try {
      const result = await this.sync('schedule', null);
      // runId 0 = sync switched off by an admin: not an incident.
      if (result.status === 'failed' && result.runId !== 0) {
        await sendOpsAlert(this.db, this.config, {
          key: 'openproject-sync',
          title: 'ซิงก์ myProject (OpenProject) ตามรอบล้มเหลว',
          detail: `run #${result.runId}: ${result.errors.slice(0, 5).join(' | ')}`,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`scheduled sync skipped/failed: ${message}`);
      if (!/already running/i.test(message)) {
        await sendOpsAlert(this.db, this.config, {
          key: 'openproject-sync',
          title: 'ซิงก์ myProject (OpenProject) ตามรอบล้มเหลว',
          detail: message,
        });
      }
    }
  }

  async sync(
    trigger: 'manual' | 'schedule',
    startedBy: string | null,
    options?: { full?: boolean },
  ): Promise<SyncResult> {
    if (this.running) {
      throw new Error('OpenProject sync already running');
    }
    const syncSources = await getSyncSourcesEnabled(this.db);
    if (!syncSources.openproject) {
      this.log.log('OpenProject sync skipped: sync is currently disabled by Admin.');
      return {
        runId: 0,
        status: 'failed',
        added: 0,
        updated: 0,
        unchanged: 0,
        errors: ['OpenProject sync ถูกปิดการใช้งานโดยผู้ดูแลระบบ (Disabled by Admin)'],
      };
    }

    const lock = await this.db.withAdvisoryLock(727101, async (): Promise<SyncResult> => {
      const creds = await this.resolveCredentials();
      if (!creds) {
        throw new Error('OpenProject URL/token is not configured');
      }

      const last = options?.full ? null : await lastSuccessfulSync(this.db, 'openproject');
      // From when the last run *started*, minus an overlap for clock skew with OpenProject.
      const since = incrementalSince(last);
      const runId = await startSyncRun(this.db, {
        connection: 'openproject',
        trigger,
        startedBy,
        since,
      });

      this.running = true;
      const errors: string[] = [];
      // P22-3: tickets myProject sent back from QA in this run (incremental only — a full
      // re-sync would replay old moves).
      const qaBounces: QaBounce[] = [];
      let added = 0;
      let updated = 0;
      let unchanged = 0;

      try {
        const settings = await getSettings(this.db);
        const mapping = settings.openprojectMapping;
        const client = this.newClient(creds);
        // Refresh OpenProject Type / Status / Enumeration / Role catalogs during sync (best-effort)
        try {
          const [opTypes, opStatuses, opEnums, opRoles] = await Promise.all([
            client.listTypes(),
            client.listStatuses(),
            client.listEnumerations(),
            client.listRoles().catch(() => []),
          ]);
          settings.openprojectTypeCatalog = opTypes
            .filter((t) => t.name?.trim())
            .map((t) => ({
              id: t.id,
              name: (t.name ?? '').trim(),
              ...(t.color ? { color: t.color } : {}),
              isMilestone: Boolean(t.isMilestone),
            }));
          settings.openprojectStatusCatalog = opStatuses
            .filter((s) => s.name?.trim())
            .map((s) => ({
              id: s.id,
              name: (s.name ?? '').trim(),
              isClosed: Boolean(s.isClosed),
              ...(s.color ? { color: s.color } : {}),
            }));
          settings.openprojectEnumerationCatalog = opEnums
            .filter((e) => e.name?.trim())
            .map((e) => ({
              id: e.id,
              name: (e.name ?? '').trim(),
              type: e._type || 'Enumeration',
              active: e.active !== false,
              ...(e.color ? { color: e.color } : {}),
            }));
          await updateSettingsTransactional(
            this.db,
            (curr) => {
              curr.openprojectTypeCatalog = settings.openprojectTypeCatalog;
              curr.openprojectStatusCatalog = settings.openprojectStatusCatalog;
              curr.openprojectEnumerationCatalog = settings.openprojectEnumerationCatalog;
              return curr;
            },
            startedBy,
          );
          await syncMasterRegistryFromOpenProject(this.db, {
            groups: [],
            types: opTypes,
            statuses: opStatuses,
            enumerations: opEnums,
            roles: opRoles,
            mapping,
          });
        } catch (catErr) {
          this.log.warn(`Skipped OP type/status catalog refresh: ${catErr instanceof Error ? catErr.message : catErr}`);
        }
        const masterSnapshot = await getMasterRegistrySnapshot(this.db, { activeOnly: false });
        const masterRules = buildMasterMapperRules(masterSnapshot);
        const sizingRubrics = (await listRubrics(this.db)).filter((r) => r.category === 'SIZING');
        // Incremental sync (since != null) MUST NOT overwrite cumulative actualMd with delta time entries.
        // OpenProject v3 work packages already carry cumulative wp.spentTime; only aggregate all entries on full sync.
        const spentHours = since ? new Map<number, number>() : await this.loadSpentHours(client, null);
        const staging = this.config.openproject.teamStaging;
        const personByOp = await this.refreshUserMap(client, staging === 'rd');
        const allPeople = await listPeople(this.db, false);
        const peopleForTrack =
          staging === 'rd' ? allPeople.filter((p) => p.active !== false) : allPeople;
        const personTrackById = new Map(
          peopleForTrack.filter((p) => p.track).map((p) => [p.id, p.track] as const),
        );
        const seenUnmappedOpUsers = new Set<number>();

        // Preload latest APPROVED due shifts once instead of querying per work package (eliminates N+1 DB query).
        const approvedShiftsMap = new Map<string, string>();
        try {
          const shiftRows = await this.db.query<{ ticket_id: string; shifted: string }>(
            `SELECT DISTINCT ON (ticket_id) ticket_id, new_first_due_on::text AS shifted
             FROM ticket_due_shifts
             WHERE status = 'APPROVED'
             ORDER BY ticket_id, approved_at DESC`,
          );
          for (const row of shiftRows) {
            if (row.shifted) {
              approvedShiftsMap.set(row.ticket_id, row.shifted.slice(0, 10));
            }
          }
        } catch {
          // Safe if table not populated or absent in minimal setups
        }

        let syncProjects = mapping.projects ?? [];
        if (syncProjects.length === 0) {
          const catalog = settings.openprojectProjectCatalog ?? [];
          const hasInactive = catalog.some((p) => p.active === false);
          if (hasInactive) {
            syncProjects = catalog
              .filter((p) => p.active !== false && p.identifier?.trim())
              .map((p) => p.identifier.trim());
            this.log.log(
              `OpenProject sync: narrowing to ${syncProjects.length} active catalog projects (skipping disabled projects).`,
            );
          } else {
            this.log.warn(
              'OpenProject sync: mapping.projects is empty — syncing every project the token can see. Set project identifiers on /integrations to narrow scope.',
            );
          }
        }

        const windowDays = mapping.syncUpdatedWithinDays ?? 365;
        const updatedSince = since
          ? since.toISOString()
          : windowDays > 0
            ? new Date(Date.now() - windowDays * 86_400_000).toISOString()
            : null;
        const blockedTickets = await getBlockedExternalIds(this.db, 'openproject', 'ticket');
        const blockedProjects = await getBlockedExternalIds(this.db, 'openproject', 'project');

        // When staging is 'rd' and Programmer CF is NOT used, query specifically for RD assignees.
        // When Programmer CF (e.g. customField42) is mapped, fetch project WPs and filter locally
        // on Programmer ?? Assignee so tickets handed off to QA/BA still match their RD developer.
        const programmerCfKey = mapping.customFields.programmer?.trim() || '';
        const targetAssigneeIds =
          staging === 'rd' && !programmerCfKey
            ? peopleForTrack.filter((p) => p.openprojectUserId != null).map((p) => String(p.openprojectUserId))
            : undefined;

        for await (const wp of client.paginateWorkPackages({
          updatedSince,
          projects: syncProjects,
          assigneeIds: targetAssigneeIds,
        })) {
          try {
            if (blockedTickets.has(String(wp.id))) {
              continue;
            }
            const projId = idFromHref(singleLink(wp._links?.['project'])?.href);
            if (projId !== null && blockedProjects.has(String(projId))) {
              continue;
            }

            const programmerUser = programmerCfKey
              ? idFromHref(singleLink(wp._links?.[programmerCfKey])?.href)
              : null;
            const assigneeUser = idFromHref(singleLink(wp._links?.['assignee'])?.href);
            const effectiveOwnerUser = programmerUser ?? assigneeUser;
            // โหมด rd (POC): ข้ามใบที่ผู้พัฒนา (Programmer หรือ fallback Assignee) ยังไม่อยู่ในคน active
            // โหมด all: ซิงก์ทุกใบในโปรเจกต์ที่เลือก แม้ยังไม่แมปคน (จำ op_users_seen แทน)
            if (staging === 'rd' && effectiveOwnerUser !== null && !personByOp.has(effectiveOwnerUser)) {
              continue;
            }

            await this.rememberAssignee(
              client,
              wp,
              personByOp,
              allPeople,
              seenUnmappedOpUsers,
              programmerCfKey,
            );
            const existing = await getWorkItemByOpId(this.db, wp.id);
            // The overlap reads tickets again that are already stored. Mapping them once more would
            // only undo edits made in myTask since then.
            const notNewer = Boolean(since && existing && !isNewerThanStored(wp.updatedAt, existing.opUpdatedAt));
            // Logging time may leave updatedAt as it was, so the logged time is compared as well.
            if (notNewer && existing?.opSpentTime === (wp.spentTime ?? null)) {
              unchanged += 1;
              continue;
            }
            // Activities (reopen) เฉพาะเมื่อใบใหม่หรือ WP อัปเดตหลัง opUpdatedAt ล่าสุด — ลด N+1
            let activities: Awaited<ReturnType<typeof client.getActivities>> | undefined;
            if (mapping.countReopens) {
              const wpUpdated = (wp.updatedAt ?? '').trim();
              const localUpdated = (existing?.opUpdatedAt ?? '').trim();
              const needsActivities =
                options?.full || !existing || !wpUpdated || !localUpdated || wpUpdated > localUpdated;
              if (needsActivities) {
                activities = await client.getActivities(wp.id);
              }
            }

            const approvedDueShift = existing ? (approvedShiftsMap.get(existing.id) ?? null) : null;

            const fresh = mapWorkPackage(wp, {
              mapping,
              hoursPerMd: settings.hoursPerMd,
              personByOpUser: personByOp,
              personTrackById,
              spentHours,
              existing: existing ?? undefined,
              activities,
              today: todayInBangkok(),
              approvedDueShift,
              masterRules,
              sizingRubrics,
            });
            // Only the logged time is new: leave everything else, edits made in myTask included.
            const mapped =
              notNewer && existing
                ? { ...existing, actualMd: fresh.actualMd, opSpentTime: fresh.opSpentTime }
                : fresh;
            // Compare what would be stored: upsertWorkItem lifts a pause on delivery the same way.
            const next = autoResumeOnDelivery(mapped, todayInBangkok());
            if (existing && stableStringify(existing) === stableStringify(next)) {
              unchanged += 1;
              continue;
            }
            await upsertWorkItem(this.db, mapped, new Date());
            if (existing && !options?.full) {
              const from = workflowStatusOf(existing);
              const to = workflowStatusOf(mapped);
              if (isQaBounce(from, to)) {
                qaBounces.push({
                  ticket: mapped,
                  from,
                  to,
                  actorId: null,
                  dedupeKey: `qa-bounce:${mapped.id}:op:${mapped.opUpdatedAt ?? ''}`,
                });
              }
            }
            if (existing) {
              updated += 1;
            } else {
              added += 1;
            }
          } catch (error) {
            errors.push(`WP ${wp.id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        const status = errors.length > 0 && added + updated + unchanged === 0 ? 'failed' : 'success';
        if (qaBounces.length > 0) await this.notifications?.qaBounced(qaBounces);
        await finishSyncRun(this.db, runId, { status, added, updated, unchanged, errors });
        await this.db.audit(startedBy, 'openproject.sync', 'openproject', {
          runId,
          status,
          added,
          updated,
          unchanged,
        });
        return { runId, status, added, updated, unchanged, errors };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(message);
        await finishSyncRun(this.db, runId, {
          status: 'failed',
          added,
          updated,
          unchanged,
          errors,
        });
        throw error;
      } finally {
        this.running = false;
      }
    });
    if (!lock.acquired) {
      throw new Error('OpenProject sync already running');
    }
    return lock.result;
  }

  private async rememberAssignee(
    client: OpenProjectClient,
    wp: OpWorkPackage,
    personByOp: Map<number, string>,
    allPeople: Person[],
    seenUnmappedOpUsers: Set<number>,
    programmerCfKey = '',
  ): Promise<void> {
    const candidateLinks = [
      programmerCfKey ? singleLink(wp._links?.[programmerCfKey]) : null,
      singleLink(wp._links?.['assignee']),
    ];
    for (const link of candidateLinks) {
      const opUserId = idFromHref(link?.href);
      if (opUserId === null || personByOp.has(opUserId) || seenUnmappedOpUsers.has(opUserId)) {
        continue;
      }
      seenUnmappedOpUsers.add(opUserId);
      const user = await client.getUser(opUserId);
      const name = user?.name || link?.title || `User ${opUserId}`;
      const login = user?.login ?? null;
      const email = user?.email ?? null;
      await upsertOpUserSeen(this.db, { opUserId, name, login, email });

      const match =
        allPeople.find((person) => email && person.email?.toLowerCase() === email.toLowerCase()) ??
        allPeople.find((person) => login && person.gitlabUsername?.toLowerCase() === login.toLowerCase()) ??
        null;
      if (match && match.openprojectUserId == null) {
        match.openprojectUserId = opUserId;
        await upsertPerson(this.db, { ...match, openprojectUserId: opUserId });
        personByOp.set(opUserId, match.id);
      }
    }
  }

  private async refreshUserMap(
    client: OpenProjectClient,
    activeOnly = true,
  ): Promise<Map<number, string>> {
    void client;
    return personByOpUserMap(this.db, activeOnly);
  }

  private async loadSpentHours(client: OpenProjectClient, since: Date | null): Promise<Map<number, number>> {
    const spent = new Map<number, number>();
    const spentFrom = since ? since.toISOString().slice(0, 10) : null;
    for await (const entry of client.paginateTimeEntries({ spentFrom })) {
      const wpId = client.workPackageIdFromTimeEntry(entry);
      if (wpId === null) {
        continue;
      }
      const hours = isoDurationToHours(entry.hours);
      spent.set(wpId, (spent.get(wpId) ?? 0) + hours);
    }
    return spent;
  }

  /**
   * When OPENPROJECT_WRITEBACK is true, PATCH assignee on the work package.
   * Returns an error string on failure; null when skipped or succeeded.
   */
  async writebackAssignee(opId: number, opUserId: number): Promise<string | null> {
    if (!this.config.openproject.writeback) {
      return null;
    }
    const creds = await this.resolveCredentials();
    if (!creds) {
      return 'OpenProject URL/token is not configured';
    }
    try {
      const client = this.newClient(creds);
      const wp = await client.getWorkPackage(opId);
      const lockVersion = typeof wp.lockVersion === 'number' ? wp.lockVersion : 0;
      await client.patchAssignee(opId, opUserId, lockVersion);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback assignee OP-${opId} failed: ${message}`);
      return message;
    }
  }

  /**
   * When OPENPROJECT_WRITEBACK is true, PATCH startDate / dueDate on the work package.
   * Never touches firstDueOn (scorecard-owned locked promise).
   */
  async writebackDates(
    opId: number,
    dates: { startDate?: string | null; dueDate?: string | null },
  ): Promise<string | null> {
    if (!this.config.openproject.writeback) {
      return null;
    }
    const creds = await this.resolveCredentials();
    if (!creds) {
      return 'OpenProject URL/token is not configured';
    }
    try {
      const client = this.newClient(creds);
      const wp = await client.getWorkPackage(opId);
      const lockVersion = typeof wp.lockVersion === 'number' ? wp.lockVersion : 0;
      await client.patchDates(opId, dates, lockVersion);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback dates OP-${opId} failed: ${message}`);
      return message;
    }
  }

  async postActivity(opId: number, commentMarkdown: string): Promise<string | null> {
    const creds = await this.resolveCredentials();
    if (!creds) {
      return 'OpenProject URL/token is not configured';
    }
    try {
      const client = this.newClient(creds);
      await client.postActivityComment(opId, commentMarkdown);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`postActivity OP-${opId} failed: ${message}`);
      return message;
    }
  }

  async syncUsers(startedBy: string | null): Promise<{
    total: number;
    created: number;
    updated: number;
    linked: number;
    inGroup: number;
    activated: number;
    deactivated: number;
    rosterGroupIds: number[];
    errors: string[];
    accessChanged: number;
  }> {
    const creds = await this.resolveCredentials();
    if (!creds) {
      throw new Error('OpenProject URL/token is not configured');
    }
    const client = this.newClient(creds);
    const settings = await getSettings(this.db);
    const weeklyQuotas = settings.weeklyQuotas;
    const rosterGroupIds = [...(settings.openprojectRosterGroupIds ?? [])];
    const rosterMemberIds = await this.resolveRosterMemberIds(client, rosterGroupIds);
    const useRosterGroups = rosterGroupIds.length > 0;

    const errors: string[] = [];
    let total = 0;
    let created = 0;
    let updated = 0;
    let linked = 0;
    let activated = 0;
    let deactivated = 0;
    const seenOpIds = new Set<number>();
    /** myProject admin flag per person, kept so access can follow myProject roles. */
    const opAdminFlags = new Map<string, boolean>();

    const people = await listPeople(this.db, false);
    const personByOp = new Map<number, Person>();
    const personByEmail = new Map<string, Person>();
    const personById = new Map<string, Person>();
    const usedGitlabUsernames = new Set<string>();

    for (const p of people) {
      if (p.openprojectUserId != null) {
        personByOp.set(p.openprojectUserId, p);
      }
      if (p.email) {
        personByEmail.set(p.email.toLowerCase().trim(), p);
      }
      personById.set(p.id.toLowerCase().trim(), p);
      if (p.gitlabUsername) {
        usedGitlabUsernames.add(p.gitlabUsername.toLowerCase().trim());
      }
    }

    try {
      for await (const user of client.paginateUsers()) {
        total += 1;
        const opUserId = user.id;
        const name =
          user.name ||
          (user.firstName && user.lastName ? `${user.firstName} ${user.lastName}` : `User ${opUserId}`);
        const login = user.login?.trim() ?? null;
        const email = user.email?.trim() ?? null;

        await upsertOpUserSeen(this.db, { opUserId, name, login, email });

        seenOpIds.add(opUserId);
        const deptTitle = user._links?.customField1?.title ?? null;
        const unitTitle = user._links?.customField2?.title ?? null;
        const roleTitle = user._links?.customField3?.title ?? null;
        const avatarUrl = normalizeOpenProjectAvatarUrl(user.avatar, opUserId, creds.url);
        const teamMap = mapDepartmentToTeam(deptTitle, unitTitle, roleTitle);
        const staging = this.config.openproject.teamStaging;
        const locked = user.status === 'locked';
        const active = resolveSyncUserActive({
          locked,
          useRosterGroups,
          inRoster: rosterMemberIds.has(opUserId),
          staging,
          isRd: teamMap.isRd,
        });

        let existing: Person | null = personByOp.get(opUserId) ?? null;
        if (!existing && email) {
          existing = personByEmail.get(email.toLowerCase().trim()) ?? null;
        }
        if (!existing && login) {
          existing = personById.get(login.toLowerCase().trim()) ?? null;
        }
        // Match by login prefix: e.g. 'chanachai.o@myhr.co.th' -> 'chanachai'
        if (!existing && login) {
          const prefix = login.split('.')[0]?.toLowerCase().trim();
          if (prefix && personById.has(prefix)) {
            existing = personById.get(prefix) ?? null;
          }
        }

        if (existing) {
          let changed = false;
          const patch: Person & { access?: AccessRole; active?: boolean } = { ...existing };
          opAdminFlags.set(patch.id, Boolean(user.admin));
          if (patch.openprojectUserId !== opUserId) {
            patch.openprojectUserId = opUserId;
            changed = true;
            linked += 1;
          }
          if (!patch.email && email) {
            patch.email = email;
            changed = true;
          }
          if ((!patch.fullName || patch.fullName.startsWith('User ')) && name) {
            patch.fullName = name;
            changed = true;
          }
          if (avatarUrl && patch.avatarUrl !== avatarUrl) {
            patch.avatarUrl = avatarUrl;
            changed = true;
          }
          if (deptTitle && patch.department !== deptTitle) {
            patch.department = deptTitle;
            changed = true;
          }
          if (unitTitle && patch.unit !== unitTitle) {
            patch.unit = unitTitle;
            changed = true;
          }
          if (roleTitle && patch.jobTitle !== roleTitle) {
            patch.jobTitle = roleTitle;
            patch.role = roleTitle;
            changed = true;
          }
          if (deptTitle) {
            if (patch.track !== teamMap.track) {
              patch.track = teamMap.track;
              changed = true;
            }
            if (patch.teamId !== teamMap.teamId) {
              patch.teamId = teamMap.teamId;
              changed = true;
            }
          }
          if (patch.active !== active) {
            if (active && !patch.active) activated += 1;
            if (!active && patch.active) deactivated += 1;
            patch.active = active;
            changed = true;
          }
          if (user.admin && patch.access !== 'admin') {
            patch.access = 'admin';
            changed = true;
          } else if (!user.admin && jobTitleLooksLikeLead(roleTitle) && patch.access === 'member') {
            // ไม่ทับ admin/lead ที่ตั้งเอง — ยกเฉพาะ member → lead จากตำแหน่ง
            patch.access = 'lead';
            changed = true;
          }
          if (changed) {
            await this.ensureOrgRows(teamMap.teamId, deptTitle);
            await upsertPerson(this.db, patch);
            personByOp.set(opUserId, patch);
            if (email) personByEmail.set(email.toLowerCase().trim(), patch);
            personById.set(patch.id.toLowerCase().trim(), patch);
            updated += 1;
          }
        } else {
          const rawId =
            (login ? login.toLowerCase().replace(/[^a-z0-9_-]/g, '') : `op-${opUserId}`) ||
            `op-${opUserId}`;
          let candidateId = rawId;
          let suffix = 1;
          while (personById.has(candidateId)) {
            candidateId = `${rawId}-${suffix++}`;
          }

          const candidateGitlab =
            login && !usedGitlabUsernames.has(login.toLowerCase()) ? login : null;
          if (candidateGitlab) {
            usedGitlabUsernames.add(candidateGitlab.toLowerCase());
          }

          const nickname =
            user.firstName ||
            (name.includes(' ') ? name.split(' ')[0] : name) ||
            login ||
            `User ${opUserId}`;
          const level: Level = 'Mid';
          const newPerson: Person & { access?: AccessRole; active?: boolean } = {
            id: candidateId,
            nickname,
            fullName: name,
            role: roleTitle || (user.admin ? 'Lead' : 'Developer'),
            level,
            track: teamMap.track,
            plannedMd: plannedMdForLevel(level, weeklyQuotas),
            teamId: teamMap.teamId,
            access: user.admin ? 'admin' : jobTitleLooksLikeLead(roleTitle) ? 'lead' : 'member',
            email,
            gitlabUsername: candidateGitlab,
            openprojectUserId: opUserId,
            active,
            avatarUrl,
            department: deptTitle,
            unit: unitTitle,
            jobTitle: roleTitle,
          };

          await this.ensureOrgRows(teamMap.teamId, deptTitle);
          await upsertPerson(this.db, newPerson);
          opAdminFlags.set(newPerson.id, Boolean(user.admin));
          personByOp.set(opUserId, newPerson);
          if (email) personByEmail.set(email.toLowerCase(), newPerson);
          personById.set(candidateId, newPerson);
          created += 1;
          if (active) activated += 1;
        }
      }

      // โหมด roster groups: ปิดคนที่ยัง active แต่ไม่อยู่ในกลุ่ม (หรือหายจาก OP)
      if (useRosterGroups) {
        const afterSync = await listPeople(this.db, false);
        for (const person of afterSync) {
          const opId = person.openprojectUserId;
          if (opId == null || !person.active) continue;
          if (rosterMemberIds.has(opId) && seenOpIds.has(opId)) continue;
          await upsertPerson(this.db, { ...person, active: false });
          deactivated += 1;
        }
      } else if (this.config.openproject.teamStaging === 'rd') {
        // โหมด POC (rd): ปิดคนที่ไม่อยู่ในขอบเขต R&D — โหมด all ไม่บังคับปิด
        await this.db.query(
          `UPDATE people SET active = false
           WHERE active = true
             AND track != 'RD'
             AND (department IS NULL OR department NOT LIKE 'RD-%')
             AND COALESCE(team_id, '') != 'rd'`,
        );
      }

      // รีเฟรช group catalog + สมาชิกกลุ่ม (best-effort) — กลุ่ม myProject ใช้เป็นตัวกรองติดตามงาน
      try {
        const groups = await client.listGroups();
        const withMembers = await Promise.all(
          groups.map(async (g) => ({ group: g, memberIds: await client.listGroupMemberUserIds(g.id) })),
        );
        settings.openprojectGroupCatalog = withMembers.map(({ group, memberIds }) => ({
          id: group.id,
          name: (group.name ?? `Group ${group.id}`).trim(),
          memberCount: memberIds.length,
        }));
        const personIdByOpUser = new Map<number, string>();
        for (const p of await listPeople(this.db, false)) {
          if (p.openprojectUserId != null) personIdByOpUser.set(p.openprojectUserId, p.id);
        }
        await this.db.tx((tx) =>
          upsertOpGroupsWithMembers(
            tx,
            withMembers.map(({ group, memberIds }) => ({
              id: group.id,
              name: group.name,
              memberPersonIds: [
                ...new Set(memberIds.map((uid) => personIdByOpUser.get(uid)).filter((id): id is string => !!id)),
              ],
            })),
          ),
        );
        await saveSettings(this.db, settings, startedBy);
      } catch (groupErr) {
        this.log.warn(
          `Skipped OP group catalog refresh: ${groupErr instanceof Error ? groupErr.message : groupErr}`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors.push(msg);
      this.log.error(`syncUsers failed: ${msg}`);
    }

    let accessChanged = 0;
    try {
      await setOpAdminFlags(this.db, opAdminFlags);
      if (settings.accessFromMyProject) {
        const changes = await applyAccessFromMyProject(this.db);
        accessChanged = changes.length;
        if (changes.length > 0) {
          await this.db.audit(startedBy, 'access.sync_from_myproject', 'people', {
            trigger: 'users.sync',
            count: changes.length,
            changes: changes.slice(0, 200).map((c) => ({ id: c.personId, from: c.current, to: c.next, role: c.fromRole })),
          });
        }
      }
    } catch (error) {
      errors.push(`access: ${error instanceof Error ? error.message : String(error)}`);
    }

    await this.db.audit(startedBy, 'openproject.sync_users', 'openproject', {
      accessChanged,
      total,
      created,
      updated,
      linked,
      inGroup: rosterMemberIds.size,
      activated,
      deactivated,
      rosterGroupIds,
      errors,
    });

    return {
      total,
      created,
      updated,
      linked,
      inGroup: rosterMemberIds.size,
      activated,
      deactivated,
      rosterGroupIds,
      errors,
      accessChanged,
    };
  }

  private async resolveRosterMemberIds(
    client: OpenProjectClient,
    rosterGroupIds: number[],
  ): Promise<Set<number>> {
    const ids = new Set<number>();
    for (const groupId of rosterGroupIds) {
      try {
        const members = await client.listGroupMemberUserIds(groupId);
        for (const id of members) ids.add(id);
      } catch (err) {
        this.log.warn(
          `Failed to load members for group ${groupId}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }
    return ids;
  }

  /** Client with the configured timeouts (OPENPROJECT_TIMEOUT_MS / _PAGE_TIMEOUT_MS / _PAGE_RETRIES). */
  private newClient(creds: { url: string; token: string }): OpenProjectClient {
    const op = this.config.openproject;
    return new OpenProjectClient(creds.url, creds.token, fetch, {
      timeoutMs: op.timeoutMs,
      pageTimeoutMs: op.pageTimeoutMs,
      pageRetries: op.pageRetries,
    });
  }

    /** Returns a live OpenProject client when URL+token are configured; otherwise null. */
  async getClient(): Promise<OpenProjectClient | null> {
    const creds = await this.resolveCredentials();
    return creds ? this.newClient(creds) : null;
  }

  /** สร้างแถว departments/teams จากแผนกจริงที่เจอใน myProject ตอน sync-users */
  private async ensureOrgRows(teamId: string, departmentTitle: string | null): Promise<void> {
    if (!teamId || teamId === 'unassigned') {
      return;
    }
    const realName = departmentTitle?.trim() || teamLabelForId(teamId);
    try {
      await upsertDepartment(this.db, { id: teamId, name: realName });
      await upsertTeam(this.db, {
        id: teamId,
        departmentId: teamId,
        name: realName,
        leadId: null,
      });
    } catch (error) {
      this.log.warn(
        `ensureOrgRows ${teamId} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async resolveCredentials(): Promise<{ url: string; token: string } | null> {
    const envUrl = this.config.openproject.url;
    const envToken = this.config.openproject.token;
    if (envUrl && envToken) {
      return { url: envUrl, token: envToken };
    }
    const row = await getConnection(this.db, 'openproject');
    if (!row) {
      return null;
    }
    const token = envToken || connectionToken(row, this.config.tokenEncKey, this.config.tokenEncKeyPrev);
    const url = envUrl || row.base_url;
    if (!url || !token || (!row.enabled && !(envUrl && envToken))) {
      return null;
    }
    return { url, token };
  }

  /** Project overview pieces from myProject, cached briefly (the project page is opened often). */
  private readonly projectOverviewCache = new Map<number, { at: number; data: Parameters<typeof buildProjectOverview>[0] }>();

  /**
   * Read-only project overview from myProject: status, description, project attributes, phases,
   * parent / sub-projects and member count. Contact phone / e-mail are left out when hideContacts.
   */
  async getProjectOverview(projectId: number, hideContacts: boolean): Promise<ProjectOverviewResponse> {
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject' };
    }
    const connection = await this.resolveCredentials();
    const baseUrl = connection?.url ?? '';
    try {
      let cached = this.projectOverviewCache.get(projectId);
      if (!cached || Date.now() - cached.at > 5 * 60_000) {
        const project = await client.getProjectRaw<OpProjectRaw>(projectId);
        const schemaHref = (project._links?.['schema'] as { href?: string } | undefined)?.href ?? '/api/v3/projects/schema';
        const [schema, versions, subprojects, memberCount] = await Promise.all([
          client.getApiResource<Record<string, unknown>>(schemaHref),
          client.listVersions(projectId).catch(() => []),
          client.listSubprojects(projectId).catch(() => []),
          client.countProjectMemberships(projectId).catch(() => null),
        ]);
        cached = {
          at: Date.now(),
          data: { project, schema, versions, subprojects, memberCount, baseUrl, hideContacts: false },
        };
        this.projectOverviewCache.set(projectId, cached);
      }
      return buildProjectOverview({ ...cached.data, baseUrl, hideContacts });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`project overview ${projectId} failed: ${message}`);
      return {
        ok: false,
        message: /OpenProject 404\b/.test(message) ? 'ไม่พบโปรเจกต์นี้ใน myProject' : `โหลดจาก myProject ไม่สำเร็จ: ${message}`,
      };
    }
  }

  /** Editable project fields with current values; user fields get the project's members as options. */
  private async projectFields(client: OpenProjectClient, projectId: number): Promise<ProjectEditField[]> {
    const form = await client.getProjectForm(projectId, {});
    const fields = projectEditFields(form.schema, form.payload);
    for (const f of fields) {
      if (f.kind !== 'user') continue;
      const href = projectUserOptionsHref(form.schema, f.key);
      if (!href) continue;
      const elements = await client.getAllowedPrincipals(href).catch(() => []);
      const current = f.options?.[0];
      const currentId = Number((current?.href ?? '').split('/').pop());
      f.options = principalOptions(elements, {
        id: Number.isFinite(currentId) ? currentId : null,
        title: current?.label ?? null,
        href: current?.href ?? null,
      }).map((o) => ({ href: o.href, label: o.label }));
    }
    return fields;
  }

  /** Form for editing a project's myProject fields (reads only). */
  async getProjectEditForm(projectId: number): Promise<ProjectEditFormResponse> {
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject' };
    }
    try {
      return { ok: true, writeback: this.config.openproject.writeback, fields: await this.projectFields(client, projectId) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`project edit form ${projectId} failed: ${message}`);
      return { ok: false, message: `โหลดฟอร์มจาก myProject ไม่สำเร็จ: ${message}` };
    }
  }

  /**
   * Saves edited project fields to myProject: checks them with POST /projects/:id/form first, and with
   * dryRun stops there. Saving needs OPENPROJECT_WRITEBACK.
   */
  async saveProjectFields(projectId: number, edits: ProjectFieldEdits, dryRun: boolean): Promise<ProjectSaveResponse> {
    if (!dryRun && !this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject' };
    }
    try {
      const fields = await this.projectFields(client, projectId);
      const { body, errors, changed } = buildProjectPatch(fields, edits);
      if (errors.length > 0) {
        return { ok: false, message: 'ข้อมูลไม่ถูกต้อง', errors };
      }
      if (changed.length === 0) {
        return { ok: false, message: 'ไม่มีฟิลด์ที่เปลี่ยน' };
      }
      const check = await client.getProjectForm(projectId, body);
      const validation = formValidationMessages(check.validationErrors);
      if (validation.length > 0) {
        return { ok: false, message: 'myProject ไม่รับค่าที่ส่งไป', errors: validation };
      }
      if (dryRun) {
        return { ok: true, dryRun: true, changed };
      }
      await client.patchProject(projectId, body);
      this.projectOverviewCache.delete(projectId);
      return { ok: true, changed };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`save project ${projectId} failed: ${message}`);
      return { ok: false, message: `บันทึกลง myProject ไม่สำเร็จ: ${message}` };
    }
  }

  /** Editable myProject custom fields of one work package: available CFs for its type, values and options. */
  async getEditableOpFields(opId: number): Promise<OpEditableFieldView[]> {
    const client = await this.getClient();
    if (!client) {
      throw new Error('OpenProject URL/token is not configured');
    }
    const wp = await client.getWorkPackage(opId);
    const lockVersion = typeof wp.lockVersion === 'number' ? wp.lockVersion : 0;
    const { schema } = await client.getWorkPackageForm(opId, { lockVersion });
    const settings = await getSettings(this.db);
    const fields = describeEditableFields(wp, schema, settings.openprojectMapping.customFields);
    await this.fillPrincipalOptions(client, wp, schema, fields);
    return fields;
  }

  /** Project members per allowedValues link, cached briefly: the drawer opens often, membership rarely changes. */
  private readonly principalCache = new Map<string, { at: number; elements: Awaited<ReturnType<OpenProjectClient['getAllowedPrincipals']>> }>();

  /** Fills the assignee / Programmer dropdowns with the project's members (users only). */
  private async fillPrincipalOptions(
    client: OpenProjectClient,
    wp: OpWorkPackage,
    schema: OpFormSchema,
    fields: OpEditableFieldView[],
  ): Promise<void> {
    for (const { view, href } of principalFieldLinks(fields, schema)) {
      let cached = this.principalCache.get(href);
      if (!cached || Date.now() - cached.at > 5 * 60_000) {
        cached = { at: Date.now(), elements: await client.getAllowedPrincipals(href) };
        this.principalCache.set(href, cached);
      }
      const link = wp._links?.[view.cfKey] as { href?: string | null; title?: string | null } | undefined;
      view.options = principalOptions(cached.elements, {
        id: typeof view.value === 'number' ? view.value : null,
        title: link?.title ?? null,
        href: link?.href ?? null,
      });
    }
  }

  /**
   * Validates edits against the work package form, then (unless dryRun) PATCHes them and re-maps the
   * work package into work_items so the drawer shows the saved values immediately.
   */
  async writebackCustomFields(
    opId: number,
    edits: OpFieldEdits,
    options: { dryRun?: boolean; allowRestricted?: boolean; extraFields?: OpTypeExtraValues } = {},
  ): Promise<OpFieldsSaveResponse> {
    if (!options.dryRun && !this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject' };
    }
    try {
      const wp = await client.getWorkPackage(opId);
      const lockVersion = typeof wp.lockVersion === 'number' ? wp.lockVersion : 0;
      const { schema } = await client.getWorkPackageForm(opId, { lockVersion });
      const settings = await getSettings(this.db);
      const available = describeEditableFields(wp, schema, settings.openprojectMapping.customFields);
      await this.fillPrincipalOptions(client, wp, schema, available);
      const { body, errors, changedKeys } = buildCustomFieldPatch(edits, available, {
        allowRestricted: options.allowRestricted === true,
      });
      if (errors.length > 0) {
        return { ok: false, message: 'ข้อมูลไม่ถูกต้อง', errors };
      }
      if (changedKeys.length === 0) {
        return { ok: false, message: 'ไม่มีฟิลด์ที่เปลี่ยน' };
      }
      let check = await client.getWorkPackageForm(opId, { lockVersion, ...body });
      const typeChanged = changedKeys.includes('opType');
      const extras = options.extraFields && typeof options.extraFields === 'object' ? options.extraFields : {};
      const extraKeys = Object.keys(extras);
      if (extraKeys.length > 0) {
        if (!typeChanged) {
          return { ok: false, message: 'ฟิลด์บังคับเพิ่มเติมส่งได้เฉพาะตอนเปลี่ยนประเภทใบงาน' };
        }
        // Only the required fields the new type reports empty may be filled here.
        const missing = describeMissingRequiredFields(check.schema, check.payload ?? {}, check.validationErrors);
        const extra = extraFieldsPatch(missing, extras);
        if (extra.errors.length > 0) {
          return { ok: false, message: 'ข้อมูลไม่ถูกต้อง', errors: extra.errors, requiredFields: missing };
        }
        Object.assign(body, extra.body);
        body['_links'] = { ...((body['_links'] as Record<string, unknown>) ?? {}), ...extra.links };
        check = await client.getWorkPackageForm(opId, { lockVersion, ...body });
      }
      const validation = formValidationMessages(check.validationErrors);
      if (validation.length > 0) {
        const requiredFields = typeChanged
          ? describeMissingRequiredFields(check.schema, check.payload ?? {}, check.validationErrors)
          : [];
        return {
          ok: false,
          message: requiredFields.length > 0 ? 'ประเภทใหม่มีฟิลด์บังคับที่ยังว่าง' : 'myProject ไม่รับค่าที่ส่งไป',
          errors: validation,
          ...(requiredFields.length > 0 ? { requiredFields } : {}),
        };
      }
      const extraChanged = extraKeys.length > 0 ? extraKeys : undefined;
      if (options.dryRun) {
        return { ok: true, dryRun: true, changed: changedKeys, extraChanged };
      }
      const patched = await client.patchWorkPackageRaw(opId, { lockVersion, ...body });
      await this.remapWorkPackage(client, patched?.id ? patched : await client.getWorkPackage(opId));
      return { ok: true, changed: changedKeys, extraChanged };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback custom fields OP-${opId} failed: ${message}`);
      if (/OpenProject 409\b/.test(message)) {
        return { ok: false, conflict: true, message: 'ใบงานถูกแก้ใน myProject ระหว่างนี้ กรุณาโหลดใหม่แล้วลองอีกครั้ง' };
      }
      return { ok: false, message };
    }
  }

  /** Required custom fields that would be empty if the ticket switched to `typeId` (nothing is saved). */
  async getTypeChangeRequirements(opId: number, typeId: number): Promise<OpTypeRequirementsResponse> {
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject', fields: [] };
    }
    try {
      const wp = await client.getWorkPackage(opId);
      const lockVersion = typeof wp.lockVersion === 'number' ? wp.lockVersion : 0;
      const form = await client.getWorkPackageForm(opId, {
        lockVersion,
        _links: { type: { href: `/api/v3/types/${typeId}` } },
      });
      return { ok: true, fields: describeMissingRequiredFields(form.schema, form.payload ?? {}, form.validationErrors) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`type requirements OP-${opId} → type ${typeId} failed: ${message}`);
      return { ok: false, message, fields: [] };
    }
  }

  /** Create-form description for a project + type: types, priorities, required custom fields, SLA context. */
  async getCreateFormInfo(
    projectId: string | number,
    typeId: number | null,
  ): Promise<{ info: OpCreateFormInfo; slaContext: OpCreateSlaContext }> {
    const client = await this.getClient();
    if (!client) {
      throw new Error('ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject');
    }
    const body = typeId ? { _links: { type: { href: `/api/v3/types/${typeId}` } } } : {};
    const { schema, payload } = await client.getCreateForm(projectId, body);
    const settings = await getSettings(this.db);
    const info = describeCreateForm(schema, payload, settings.openprojectMapping.customFields);
    const typeLink = (payload as { _links?: { type?: { href?: string } } })._links?.type?.href ?? '';
    const effectiveTypeId = typeId ?? (Number(/\/(\d+)$/.exec(typeLink)?.[1]) || null);
    const slaContext = await this.createSlaContext(effectiveTypeId, info);
    return { info, slaContext };
  }

  private async createSlaContext(typeId: number | null, info: OpCreateFormInfo): Promise<OpCreateSlaContext> {
    const settings = await getSettings(this.db);
    const master = await getMasterRegistrySnapshot(this.db, { activeOnly: false });
    const masterType = typeId != null ? master.types.find((t) => t.opTypeId === typeId) : undefined;
    return {
      ticketType: masterType?.scoringCategory ?? 'Feature',
      opType: masterType?.name ?? info.types.find((t) => t.id === typeId)?.name ?? null,
      autoSla: settings.openprojectMapping.autoSla ?? null,
    };
  }

  /**
   * Creates a work package from the Scorecard create dialog: fills empty SLA dates (Auto-SLA), validates with
   * the project's create form, then (unless dryRun) POSTs it and maps it into work_items.
   */
  async createTicketFromForm(
    req: OpCreateTicketRequest,
    people: { assigneeOpId: number | null; programmerOpId: number | null },
    options: { dryRun?: boolean } = {},
  ): Promise<OpCreateTicketResponse> {
    if (!options.dryRun && !this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject' };
    }
    try {
      const typeId = Number(req.typeId);
      const typeBody = { _links: { type: { href: `/api/v3/types/${typeId}` } } };
      const first = await client.getCreateForm(req.projectId, typeBody);
      const settings = await getSettings(this.db);
      const customFields = settings.openprojectMapping.customFields;
      const info = describeCreateForm(first.schema, first.payload, customFields);
      const slaContext = await this.createSlaContext(typeId, info);

      const today = todayInBangkok();
      const priorityId = req.priorityId ?? info.defaultPriorityId;
      const priorityName = info.priorities.find((p) => p.id === priorityId)?.name ?? null;
      const sla = autoCreateSlaDates(slaContext, {
        priority: priorityName,
        receiptDate: req.receiptDate || null,
        startDate: req.startDate || null,
        today,
      });
      const autoFilled: string[] = [];
      const filled: OpCreateTicketRequest = { ...req, priorityId };
      if (!filled.startDate && info.supports.startDate) {
        filled.startDate = today;
        autoFilled.push('startDate');
      }
      const fill = (key: 'receiptDate' | 'alertDate' | 'policyDate' | 'dueDate', value: string | null) => {
        if (!filled[key] && value) {
          filled[key] = value;
          autoFilled.push(key);
        }
      };
      if (info.supports.receiptDate) fill('receiptDate', sla.receiptDate);
      if (info.supports.policyDate) fill('policyDate', sla.policyDate);
      if (info.supports.alertDate) fill('alertDate', sla.alertDate);
      if (info.supports.dueDate) fill('dueDate', sla.dueDate);

      const { body, errors } = buildCreateBody(filled, {
        info,
        customFields,
        assigneeOpId: people.assigneeOpId,
        programmerOpId: people.programmerOpId,
        hoursPerMd: settings.hoursPerMd || 6,
      });
      if (errors.length > 0) {
        return { ok: false, message: 'ข้อมูลไม่ครบหรือไม่ถูกต้อง', errors, autoFilled };
      }
      const check = await client.getCreateForm(req.projectId, body);
      const validation = createFormValidationMessages(check.validationErrors, check.schema);
      if (validation.length > 0) {
        return { ok: false, message: 'myProject ไม่รับค่าที่ส่งไป', errors: validation, autoFilled };
      }
      if (options.dryRun) {
        return { ok: true, dryRun: true, autoFilled };
      }
      const wp = await client.createWorkPackageRaw(req.projectId, body);
      try {
        await this.remapWorkPackage(client, wp);
      } catch (error) {
        this.log.warn(`map new OP-${wp.id} failed (next sync will pick it up): ${error instanceof Error ? error.message : String(error)}`);
      }
      return { ok: true, ticketId: ticketIdFor(wp.id), opId: wp.id, subject: wp.subject, autoFilled };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`create work package in ${String(req.projectId)} failed: ${message}`);
      return { ok: false, message };
    }
  }

  /** Maps one fresh work package with the same context rules as the sync loop and stores it. */
  private async remapWorkPackage(client: OpenProjectClient, wp: OpWorkPackage): Promise<void> {
    const settings = await getSettings(this.db);
    const mapping = settings.openprojectMapping;
    const staging = this.config.openproject.teamStaging;
    const personByOp = await this.refreshUserMap(client, staging === 'rd');
    const allPeople = await listPeople(this.db, false);
    const personTrackById = new Map(
      allPeople
        .filter((p) => p.track && (staging !== 'rd' || p.active !== false))
        .map((p) => [p.id, p.track] as const),
    );
    const existing = await getWorkItemByOpId(this.db, wp.id);
    let approvedDueShift: string | null = null;
    if (existing) {
      const rows = await this.db
        .query<{ shifted: string }>(
          `SELECT new_first_due_on::text AS shifted FROM ticket_due_shifts
           WHERE ticket_id = $1 AND status = 'APPROVED' ORDER BY approved_at DESC LIMIT 1`,
          [existing.id],
        )
        .catch(() => [] as { shifted: string }[]);
      approvedDueShift = rows[0]?.shifted?.slice(0, 10) ?? null;
    }
    const activities = mapping.countReopens ? await client.getActivities(wp.id) : undefined;
    const masterRules = buildMasterMapperRules(await getMasterRegistrySnapshot(this.db, { activeOnly: false }));
    const mapped = mapWorkPackage(wp, {
      mapping,
      hoursPerMd: settings.hoursPerMd,
      personByOpUser: personByOp,
      personTrackById,
      spentHours: new Map(),
      existing: existing ?? undefined,
      activities,
      today: todayInBangkok(),
      approvedDueShift,
      masterRules,
    });
    await upsertWorkItem(this.db, mapped, new Date());
  }

  /**
   * When OPENPROJECT_WRITEBACK is true, POST a time entry on the work package.
   * Returns null on success, or an error message.
   */
  async writebackTimeEntry(payload: {
    workPackageId: number;
    hours: string;
    spentOn: string;
    comment?: string;
  }): Promise<string | null> {
    if (!this.config.openproject.writeback) {
      return 'writebackDisabled';
    }
    const client = await this.getClient();
    if (!client) {
      return 'OpenProject URL/token is not configured';
    }
    try {
      await client.createTimeEntry(payload);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback time entry OP-${payload.workPackageId} failed: ${message}`);
      return message;
    }
  }

  async writebackComment(opId: number, commentMarkdown: string): Promise<string | null> {
    if (!this.config.openproject.writeback) {
      return 'writebackDisabled';
    }
    return this.postActivity(opId, commentMarkdown);
  }

  /**
   * Move a work package to the first of `candidates` (statuses of one board stage) that
   * its OpenProject workflow allows, then PATCH it. Returns the status written.
   */
  async writebackWorkflowStatus(
    opId: number,
    stage: WorkflowStatus,
    candidates: readonly OpStatusCandidate[],
  ): Promise<
    | { ok: true; status: OpStatusCandidate }
    | { ok: false; message: string; writebackDisabled?: boolean }
  > {
    if (!this.config.openproject.writeback) {
      return {
        ok: false,
        writebackDisabled: true,
        message: 'Writeback ปิดอยู่ (OPENPROJECT_WRITEBACK=false) — ย้ายสถานะใบงานจาก myProject ไม่ได้',
      };
    }
    if (candidates.length === 0) {
      return { ok: false, message: `ขั้น ${stage} ไม่มีสถานะคู่บน myProject` };
    }
    const client = await this.getClient();
    if (!client) {
      return { ok: false, message: 'OpenProject URL/token is not configured' };
    }
    try {
      const wp = await client.getWorkPackage(opId);
      const lockVersion = typeof wp.lockVersion === 'number' ? wp.lockVersion : 0;
      const { schema } = await client.getWorkPackageForm(opId, { lockVersion });
      const allowedIds = allowedStatusIdsFromSchema(schema);
      const target = pickAllowedOpStatus(candidates, allowedIds);
      if (!target) {
        const current = singleLink(wp._links?.['status'])?.title?.trim() || 'สถานะปัจจุบัน';
        return {
          ok: false,
          message: `myProject ไม่อนุญาตให้ย้ายจาก "${current}" ไป ${stage} (${candidates
            .map((c) => c.name)
            .join(' / ')})`,
        };
      }
      await client.patchStatus(opId, target.id, lockVersion);
      return { ok: true, status: target };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback status OP-${opId} failed: ${message}`);
      return { ok: false, message: `myProject ปฏิเสธการย้ายสถานะ: ${message}` };
    }
  }
}

function singleLink(link: OpLink | OpLink[] | undefined): OpLink | undefined {
  return Array.isArray(link) ? link[0] : link;
}

/** Without a readable time on both sides the ticket counts as newer, so it is never skipped by mistake. */
function isNewerThanStored(updatedAt: string | null | undefined, stored: string | null | undefined): boolean {
  const incoming = Date.parse(updatedAt ?? '');
  const known = Date.parse(stored ?? '');
  return Number.isNaN(incoming) || Number.isNaN(known) || incoming > known;
}
