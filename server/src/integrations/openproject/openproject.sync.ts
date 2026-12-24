import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { thaiCronJob } from '../../common/job-schedule';
import { AccessRole, Level, LiveTicketFields, Person, Ticket, WorkflowStatus } from '../../../../shared/domain/models';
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
import {
  LateOpening,
  LateOpeningState,
  lateOpeningState,
  withLateOpening,
} from '../../../../shared/domain/late-opening';
import { isQaBounce } from '../../../../shared/domain/notifications';
import { NotificationsService, QaBounce } from '../../notifications/notifications.service';
import { sendOpsAlert } from '../../common/ops-alert';
import { listRubrics } from '../../data/rubrics.repo';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { Db, Queryable } from '../../db/db.service';
import { AppSettings } from '../../data/types';
import { RubricDefinition } from '../../../../shared/domain/rubrics';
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
  OpEditableFieldKey,
  OpEditableFieldView,
  OpFieldEdits,
  OpFieldsSaveResponse,
  OpTypeExtraValues,
  OpTypeRequirementsResponse,
} from '../../../../shared/domain/op-fields';
import { OpenProjectClient, OpenProjectHttpError } from './openproject.client';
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
import { allowedStatusesFromSchema, allowedStatusIdsFromSchema } from './op-status';
import { actorNote, signedComment, type OpAllowedStatus, type TimeActivity } from '../../../../shared/domain/ticket-writes';
import { cronIntervalMs, failedTickets, incrementalSince, isSyncStale } from './sync-window';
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
  userIdFromLink,
  idFromHref,
  interruptedByOf,
  lateOpeningOf,
  isoDurationToHours,
  liveTicketFields,
  mapWorkPackage,
  OpActivity,
  OpenProjectMapping,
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
  /** Tickets left out: blocked, or in the pilot stage owned by someone who is switched off. */
  skipped: number;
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
/** Missing tickets read in one run, so a run stays within a few minutes. */
const MISSING_PER_RUN = 100;

@Injectable()
export class OpenProjectSyncService implements OnModuleInit {
  private readonly log = new Logger(OpenProjectSyncService.name);
  private running = false;
  /** When a run last looked for tickets it never stored. */
  private missingCheckedAt = 0;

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
      const job = thaiCronJob(expr, () => {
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
    const watchdog = thaiCronJob(SYNC_WATCHDOG_CRON, () => {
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
        skipped: 0,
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
      let skipped = 0;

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
        // Incremental sync (since != null) MUST NOT overwrite cumulative actualMd with delta time entries.
        // OpenProject v3 work packages already carry cumulative wp.spentTime; only aggregate all entries on full sync.
        const spentHours = since ? new Map<number, number>() : await this.loadSpentHours(client, null);
        const setup = await this.mapSetup(settings);
        const { staging, programmerCfKey } = setup;

        // Preload latest APPROVED due shifts once instead of querying per work package (eliminates N+1 DB query).
        const approvedShifts = await latestApprovedShifts(this.db);

        const syncProjects = syncedProjects(settings);
        if ((mapping.projects ?? []).length === 0) {
          if (syncProjects.length > 0) {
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
        const windowStart = windowDays > 0 ? new Date(Date.now() - windowDays * 86_400_000).toISOString() : null;
        const updatedSince = since ? since.toISOString() : windowStart;
        // When staging is 'rd' and Programmer CF is NOT used, query specifically for RD assignees.
        // When Programmer CF (e.g. customField42) is mapped, fetch project WPs and filter locally
        // on Programmer ?? Assignee so tickets handed off to QA/BA still match their RD developer.
        const targetAssigneeIds =
          staging === 'rd' && !programmerCfKey
            ? [...setup.personByOp.keys()].map(String)
            : undefined;

        const read = new Set<number>();
        for await (const wp of client.paginateWorkPackages({
          updatedSince,
          projects: syncProjects,
          assigneeIds: targetAssigneeIds,
        })) {
          read.add(wp.id);
          try {
            if (isSkippedTicket(wp, setup)) {
              skipped += 1;
              continue;
            }
            const { result, bounce } = await this.storeWorkPackage(client, wp, setup, {
              onlyIfNewer: Boolean(since),
              readHistory: options?.full ? 'always' : 'if-newer',
              fromPage: true,
              spentHours,
              approvedShifts,
            });
            if (result === 'added') added += 1;
            else if (result === 'updated') updated += 1;
            else unchanged += 1;
            if (bounce && !options?.full) qaBounces.push(bounce);
          } catch (error) {
            errors.push(`WP ${wp.id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        // A ticket the last run could not read is past the time this run starts from: read it again.
        for (const opId of failedTickets(last)) {
          if (errors.some((message) => message.startsWith(`WP ${opId}:`))) continue;
          try {
            const wp = await client.getWorkPackage(opId);
            if (isSkippedTicket(wp, setup)) continue;
            const { result } = await this.storeWorkPackage(client, wp, setup, {
              onlyIfNewer: true,
              readHistory: 'if-newer',
              approvedShifts,
            });
            if (result === 'added') added += 1;
            else if (result === 'updated') updated += 1;
          } catch (error) {
            // Deleted in myProject: nothing left to read.
            if (error instanceof OpenProjectHttpError && error.status === 404) continue;
            errors.push(`WP ${opId}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        // Tickets left out in an earlier run (their owner was not in use yet) are on none of these
        // pages until myProject changes them.
        const inWindow = { updatedSince: windowStart, projects: syncProjects, assigneeIds: targetAssigneeIds };
        const fullCheck = since !== null && this.missingCheckDue(trigger);
        const missing = fullCheck ? await this.missingTickets(client, inWindow, read) : [];
        let filled = 0;
        for (const opId of missing.slice(0, MISSING_PER_RUN)) {
          try {
            const wp = await client.getWorkPackage(opId);
            if (isSkippedTicket(wp, setup)) continue;
            await this.storeWorkPackage(client, wp, setup, { onlyIfNewer: true, readHistory: 'if-newer', approvedShifts });
            filled += 1;
          } catch (error) {
            errors.push(`WP ${opId}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        added += filled;
        // More to fill: go on in the next run instead of tomorrow.
        if (filled > 0 && missing.length > MISSING_PER_RUN) this.missingCheckedAt = 0;

        // Nor does myProject touch a ticket when time is logged on it.
        const retimed = since ? await this.ticketsWithOtherTime(client, fullCheck ? null : since, read) : [];
        for (const opId of retimed.slice(0, MISSING_PER_RUN)) {
          try {
            const wp = await client.getWorkPackage(opId);
            if (isSkippedTicket(wp, setup)) continue;
            const { result } = await this.storeWorkPackage(client, wp, setup, {
              onlyIfNewer: true,
              readHistory: 'if-newer',
              approvedShifts,
            });
            if (result === 'updated') updated += 1;
          } catch (error) {
            this.log.warn(`time logged on OP-${opId} not read: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        // myProject does not touch a ticket when its status is renamed, so no page above lists these.
        for (const opId of await ticketsAgainstTheirStatus(this.db, setup)) {
          try {
            const wp = await client.getWorkPackage(opId);
            if (isSkippedTicket(wp, setup)) continue;
            const { result } = await this.storeWorkPackage(client, wp, setup, {
              onlyIfNewer: false,
              readHistory: 'always',
              approvedShifts,
            });
            if (result === 'updated') updated += 1;
          } catch (error) {
            this.log.warn(`OP-${opId} does not match its status: ${error instanceof Error ? error.message : String(error)}`);
          }
        }

        const status = errors.length > 0 && added + updated + unchanged === 0 ? 'failed' : 'success';
        if (qaBounces.length > 0) await this.notifications?.qaBounced(qaBounces);
        await finishSyncRun(this.db, runId, { status, added, updated, unchanged, skipped, errors });
        await this.db.audit(startedBy, 'openproject.sync', 'openproject', {
          runId,
          status,
          added,
          updated,
          unchanged,
          skipped,
        });
        return { runId, status, added, updated, unchanged, skipped, errors };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(message);
        await finishSyncRun(this.db, runId, {
          status: 'failed',
          added,
          updated,
          unchanged,
          skipped,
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

  /** Once a day in scheduled runs, and whenever someone starts the sync by hand. */
  private missingCheckDue(trigger: 'manual' | 'schedule'): boolean {
    if (trigger === 'schedule' && Date.now() - this.missingCheckedAt < 86_400_000) return false;
    this.missingCheckedAt = Date.now();
    return true;
  }

  /** Tickets in the sync's window that were never stored, newest first. */
  private async missingTickets(
    client: OpenProjectClient,
    window: { updatedSince: string | null; projects: string[]; assigneeIds?: string[] },
    alreadyRead: ReadonlySet<number>,
  ): Promise<number[]> {
    try {
      const ids = await client.listWorkPackageIds(window);
      const rows = await this.db.query<{ op_id: number }>('SELECT op_id FROM work_items WHERE op_id IS NOT NULL');
      const stored = new Set(rows.map((row) => Number(row.op_id)));
      return ids.filter((id) => !stored.has(id) && !alreadyRead.has(id)).sort((a, b) => b - a);
    } catch (error) {
      this.log.warn(`could not look for missing tickets: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  /**
   * Stored tickets whose logged time may differ from what is stored: those with an entry changed since
   * `since`, or, with null, those whose entries add up to something else. Only the latter sees an entry
   * that was deleted.
   */
  private async ticketsWithOtherTime(
    client: OpenProjectClient,
    since: Date | null,
    alreadyRead: ReadonlySet<number>,
  ): Promise<number[]> {
    try {
      const logged = await this.loadSpentHours(client, since);
      const rows = await this.db.query<{ op_id: number; spent: string | null }>(
        `SELECT op_id, data->>'opSpentTime' AS spent FROM work_items
         WHERE deleted_at IS NULL AND (op_id = ANY($1::int[]) OR ($2 AND op_id IS NOT NULL AND data->>'opSpentTime' IS NOT NULL))`,
        [[...logged.keys()], since === null],
      );
      return rows
        .filter((row) => since || Math.abs((logged.get(Number(row.op_id)) ?? 0) - isoDurationToHours(row.spent)) > 0.01)
        .map((row) => Number(row.op_id))
        .filter((id) => !alreadyRead.has(id));
    } catch (error) {
      this.log.warn(`could not read the logged time: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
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
      const opUserId = userIdFromLink(link);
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

  /** Settings, people and rules needed to turn myProject tickets into stored ones. */
  private async mapSetup(settings: AppSettings): Promise<MapSetup> {
    const staging = this.config.openproject.teamStaging;
    const [master, rubrics, personByOp, allPeople, blockedTickets, blockedProjects] = await Promise.all([
      getMasterRegistrySnapshot(this.db, { activeOnly: false }),
      listRubrics(this.db),
      personByOpUserMap(this.db, staging === 'rd'),
      listPeople(this.db, false),
      getBlockedExternalIds(this.db, 'openproject', 'ticket'),
      getBlockedExternalIds(this.db, 'openproject', 'project'),
    ]);
    const inUse = new Set(personByOp.values());
    return {
      mapping: settings.openprojectMapping,
      hoursPerMd: settings.hoursPerMd,
      staging,
      programmerCfKey: settings.openprojectMapping.customFields.programmer?.trim() || '',
      masterRules: buildMasterMapperRules(master),
      sizingRubrics: rubrics.filter((r) => r.category === 'SIZING'),
      personByOp,
      allPeople,
      personTrackById: new Map(
        allPeople
          .filter((p) => p.track && (staging !== 'rd' || p.active !== false || inUse.has(p.id)))
          .map((p) => [p.id, p.track] as const),
      ),
      blockedTickets,
      blockedProjects,
      seenUnmappedOpUsers: new Set(),
    };
  }

  /**
   * The one way a myProject ticket becomes a stored ticket: the sync, opening a ticket and editing
   * its fields all come through here, so they cannot disagree.
   */
  private async storeWorkPackage(
    client: OpenProjectClient,
    wp: OpWorkPackage,
    setup: MapSetup,
    options: {
      /** Leave tickets alone that myProject has not changed since they were stored. */
      onlyIfNewer: boolean;
      /** Reading the history costs one more request, so the regular sync only does it for newer tickets. */
      readHistory: 'always' | 'if-newer';
      /** The ticket comes from a list page, which may have been read a while ago. */
      fromPage?: boolean;
      /** History the caller has already read. */
      activities?: OpActivity[];
      /** Logged hours per ticket from a full sync; without it the ticket's own total counts. */
      spentHours?: Map<number, number>;
      approvedShifts?: Map<string, string>;
    },
  ): Promise<{ result: 'added' | 'updated' | 'unchanged'; ticket: Ticket; bounce: QaBounce | null }> {
    await this.rememberAssignee(
      client,
      wp,
      setup.personByOp,
      setup.allPeople,
      setup.seenUnmappedOpUsers,
      setup.programmerCfKey,
    );
    const known = await getWorkItemByOpId(this.db, wp.id);
    let spentHours = options.spentHours;
    // The time differs but updatedAt does not, so nothing tells which is newer: ask myProject now.
    if (
      options.fromPage &&
      known?.opSpentTime !== undefined &&
      Date.parse(wp.updatedAt ?? '') === Date.parse(known.opUpdatedAt ?? '') &&
      known.opSpentTime !== (wp.spentTime ?? null)
    ) {
      wp = await client.getWorkPackage(wp.id);
      spentHours = undefined;
    }
    // Logging time may leave updatedAt as it was, so the logged time is compared as well. The tickets
    // that interrupted this one and the late opening are compared for copies stored before they were kept.
    const nothingNew = (stored: Ticket) =>
      options.onlyIfNewer &&
      !isNewerThanStored(wp.updatedAt, stored.opUpdatedAt) &&
      stored.opSpentTime === (wp.spentTime ?? null) &&
      stableStringify(stored.interruptedBy) === stableStringify(interruptedByOf(wp, setup.mapping)) &&
      stableStringify(stored.lateOpening) === stableStringify(openedLate(wp, setup, stored));
    // Mapping an unchanged ticket once more would only undo edits made in myTask since then.
    if (known && (isOlderThanStored(wp.updatedAt, known.opUpdatedAt) || nothingNew(known))) {
      return { result: 'unchanged', ticket: known, bounce: null };
    }
    let activities: OpActivity[] | undefined;
    if (
      setup.mapping.countReopens &&
      (options.readHistory === 'always' || !known || isNewerThanStored(wp.updatedAt, known.opUpdatedAt))
    ) {
      activities = options.activities ?? (await client.getActivities(wp.id));
    }

    return this.db.tx(async (tx) => {
      // Read again under a lock: another save may have come in while the history was read.
      const existing = await getWorkItemByOpId(tx, wp.id, { forUpdate: true });
      const overtaken =
        existing?.opUpdatedAt !== known?.opUpdatedAt && !isNewerThanStored(wp.updatedAt, existing?.opUpdatedAt);
      if (
        existing &&
        (overtaken || isOlderThanStored(wp.updatedAt, existing.opUpdatedAt) || nothingNew(existing))
      ) {
        return { result: 'unchanged', ticket: existing, bounce: null };
      }
      const shifts = options.approvedShifts ?? (existing ? await latestApprovedShifts(tx, existing.id) : null);
      const fresh = mapWorkPackage(wp, {
        mapping: setup.mapping,
        hoursPerMd: setup.hoursPerMd,
        personByOpUser: setup.personByOp,
        personTrackById: setup.personTrackById,
        spentHours: spentHours ?? new Map(),
        existing: existing ?? undefined,
        activities,
        today: todayInBangkok(),
        approvedDueShift: (existing && shifts?.get(existing.id)) ?? null,
        masterRules: setup.masterRules,
        sizingRubrics: setup.sizingRubrics,
      });
      // Only the logged time, the interrupt link or the late opening is new: leave everything else,
      // edits made in myTask included.
      const sameVersion = options.onlyIfNewer && existing && !isNewerThanStored(wp.updatedAt, existing.opUpdatedAt);
      const mapped = sameVersion
        ? withLateOpening(
            { ...existing, actualMd: fresh.actualMd, opSpentTime: fresh.opSpentTime, interruptedBy: fresh.interruptedBy },
            openedLate(wp, setup, existing),
          )
        : fresh;
      // Compare what would be stored: upsertWorkItem lifts a pause on delivery the same way.
      const next = autoResumeOnDelivery(mapped, todayInBangkok());
      if (existing && stableStringify(existing) === stableStringify(next)) {
        return { result: 'unchanged', ticket: existing, bounce: null };
      }
      const ticket = await upsertWorkItem(tx, mapped, new Date());
      const from = existing ? workflowStatusOf(existing) : null;
      const to = workflowStatusOf(mapped);
      const bounce: QaBounce | null =
        from && isQaBounce(from, to)
          ? { ticket: mapped, from, to, actorId: null, dedupeKey: `qa-bounce:${mapped.id}:op:${mapped.opUpdatedAt ?? ''}` }
          : null;
      return { result: existing ? 'updated' : 'added', ticket, bounce };
    });
  }

  /**
   * Stores which urgent tickets interrupted which work, for tickets stored before that link was kept.
   * The regular sync only reads tickets myProject changed, so it would never reach the old ones.
   */
  async fillInterrupts(): Promise<{ read: number; updated: number; errors: string[] }> {
    const settings = await getSettings(this.db);
    const field = settings.openprojectMapping.customFields.effectFromImmediate?.trim();
    if (!field) throw new Error('the myProject field "Effect from immediate" is not mapped');
    const client = await this.getClient();
    if (!client) throw new Error('the myProject connection is not set up');
    const setup = await this.mapSetup(settings);
    const windowDays = setup.mapping.syncUpdatedWithinDays ?? 365;
    const result = { read: 0, updated: 0, errors: [] as string[] };
    for await (const wp of client.paginateWorkPackages({
      updatedSince: windowDays > 0 ? new Date(Date.now() - windowDays * 86_400_000).toISOString() : null,
      projects: syncedProjects(settings),
      ticked: field,
    })) {
      result.read += 1;
      if (isSkippedTicket(wp, setup)) continue;
      try {
        const stored = await this.storeWorkPackage(client, wp, setup, {
          onlyIfNewer: true,
          readHistory: 'if-newer',
          fromPage: true,
        });
        if (stored.result !== 'unchanged') result.updated += 1;
      } catch (error) {
        result.errors.push(`WP ${wp.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return result;
  }

  /**
   * Stores which R&D tickets were opened after the work was done, for tickets stored before that was
   * kept, and moves their lateness with it. Lists them only, unless `apply`.
   */
  async fillLateOpenings(options: {
    closedFrom: string;
    only?: readonly string[] | null;
    apply: boolean;
  }): Promise<LateOpeningFill> {
    const client = await this.getClient();
    if (!client) throw new Error('the myProject connection is not set up');
    const setup = await this.mapSetup(await getSettings(this.db));
    // Only a date people typed says when the work was done.
    const rows = await this.db.query<{ op_id: number }>(
      `SELECT op_id FROM work_items
       WHERE source = 'openproject' AND op_id IS NOT NULL AND deleted_at IS NULL AND track IN ('RD', 'RND')
         AND (NOT closed OR closed_on >= $1::date)
         AND (NULLIF(data->>'receiptDate', '') IS NOT NULL AND COALESCE(data->'slaAutoFilled'->>'receipt', 'false') <> 'true'
           OR NULLIF(data->>'replyDate', '') IS NOT NULL AND COALESCE(data->'slaAutoFilled'->>'reply', 'false') <> 'true')
         AND ($2::text[] IS NULL OR id = ANY($2::text[]))
       ORDER BY op_id`,
      [options.closedFrom, options.only ?? null],
    );
    const result: LateOpeningFill = { read: 0, updated: 0, changes: [], errors: [] };
    const visit = async (wp: OpWorkPackage) => {
      result.read += 1;
      const known = await getWorkItemByOpId(this.db, wp.id);
      if (!known || isSkippedTicket(wp, setup)) return;
      const lateOpening = openedLate(wp, setup, known);
      if (stableStringify(known.lateOpening) === stableStringify(lateOpening)) return;
      try {
        let next = withLateOpening(known, lateOpening);
        if (options.apply) {
          const saved = await this.storeWorkPackage(client, wp, setup, {
            onlyIfNewer: true,
            readHistory: 'if-newer',
            fromPage: true,
          });
          next = saved.ticket;
          if (saved.result !== 'unchanged') result.updated += 1;
        }
        result.changes.push({
          ticketId: known.id,
          assigneeId: known.assigneeId,
          openedOn: lateOpening?.openedOn ?? '',
          sentOn: lateOpening?.sentOn ?? null,
          state: lateOpeningState(next),
          weekOffsetFrom: known.weekOffset,
          weekOffsetTo: next.weekOffset,
        });
      } catch (error) {
        result.errors.push(`WP ${wp.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const unread = await client.readWorkPackages(rows.map((r) => r.op_id), visit);
    if (unread.length > 0) result.errors.push(`not readable: ${unread.map((id) => `OP-${id}`).join(', ')}`);
    return result;
  }

  /**
   * Opening a ticket is an early sync of that one ticket, under the sync's own rules: what the sync
   * would skip is not saved. Returns the ticket to show, or null to keep showing the stored one,
   * which may then be behind myProject.
   */
  async syncOpenedTicket(
    client: OpenProjectClient,
    wp: OpWorkPackage,
    activities: OpActivity[],
  ): Promise<{ ticket: Ticket | null; live: LiveTicketFields; error: string | null }> {
    const settings = await getSettings(this.db);
    const live = liveTicketFields(wp, settings.openprojectMapping);
    try {
      const enabled = (await getSyncSourcesEnabled(this.db)).openproject;
      if (!enabled || !isProjectInScope(wp, settings)) {
        return { ticket: null, live, error: null };
      }
      const setup = await this.mapSetup(settings);
      if (isSkippedTicket(wp, setup)) {
        return { ticket: null, live, error: null };
      }
      const { ticket, bounce } = await this.storeWorkPackage(client, wp, setup, {
        onlyIfNewer: true,
        readHistory: 'if-newer',
        activities,
      });
      if (bounce) await this.notifications?.qaBounced([bounce]);
      return { ticket, live, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`saving opened OP-${wp.id} failed (next sync will pick it up): ${message}`);
      return { ticket: null, live, error: message };
    }
  }

  /** Hours per ticket of all entries, or of those changed since `since`. */
  private async loadSpentHours(client: OpenProjectClient, since: Date | null): Promise<Map<number, number>> {
    const spent = new Map<number, number>();
    for await (const entry of client.paginateTimeEntries({ updatedSince: since?.toISOString() })) {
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
   * When OPENPROJECT_WRITEBACK is true, writes who does the work: Assignee, and Programmer on the types
   * that have it, so the score stays with them after the ticket is passed on for review and testing.
   * Returns an error string on failure; null when skipped or succeeded.
   */
  async writebackOwner(opId: number, opUserId: number): Promise<string | null> {
    if (!this.config.openproject.writeback) {
      return null;
    }
    const result = await this.writebackCustomFields(
      opId,
      { assignee: opUserId, programmer: opUserId },
      { allowRestricted: true, skipMissing: ['programmer'] },
    );
    return result.ok ? null : result.errors?.join(' · ') || result.message || 'myProject ไม่รับค่าที่ส่งไป';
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

  async postActivity(opId: number, commentMarkdown: string, options: { notify?: boolean } = {}): Promise<string | null> {
    try {
      const client = await this.getClient();
      if (!client) {
        return 'OpenProject URL/token is not configured';
      }
      await client.postActivityComment(opId, commentMarkdown, options);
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
    const teamsInUse = new Set(people.filter((p) => p.active !== false).map((p) => p.teamId));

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
        const teamMap = mapDepartmentToTeam(deptTitle, unitTitle, roleTitle, settings.departmentTrackOverrides);
        const staging = this.config.openproject.teamStaging;
        const locked = user.status === 'locked';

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

        const active = resolveSyncUserActive({
          locked,
          useRosterGroups,
          inRoster: rosterMemberIds.has(opUserId),
          staging,
          isRd: teamMap.isRd,
          inUse: existing ? existing.active !== false : teamsInUse.has(teamMap.teamId),
        });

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
  private newClient(creds: { url: string; token: string }, deadline?: AbortSignal): OpenProjectClient {
    const op = this.config.openproject;
    return new OpenProjectClient(creds.url, creds.token, fetch, {
      timeoutMs: op.timeoutMs,
      pageTimeoutMs: op.pageTimeoutMs,
      pageRetries: op.pageRetries,
      deadline,
    });
  }

    /** Returns a live OpenProject client when URL+token are configured; otherwise null. */
  async getClient(deadline?: AbortSignal): Promise<OpenProjectClient | null> {
    const creds = await this.resolveCredentials();
    return creds ? this.newClient(creds, deadline) : null;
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
    options: {
      dryRun?: boolean;
      allowRestricted?: boolean;
      extraFields?: OpTypeExtraValues;
      /** Edits to leave out, instead of refusing them all, when the ticket's type lacks the field. */
      skipMissing?: readonly OpEditableFieldKey[];
    } = {},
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
      const wanted = { ...edits };
      for (const key of options.skipMissing ?? []) {
        if (!available.some((field) => field.key === key)) delete wanted[key];
      }
      const { body, errors, changedKeys } = buildCustomFieldPatch(wanted, available, {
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

  /** Stores a ticket myTask has just written to myProject. */
  private async remapWorkPackage(client: OpenProjectClient, wp: OpWorkPackage): Promise<void> {
    const setup = await this.mapSetup(await getSettings(this.db));
    const { bounce } = await this.storeWorkPackage(client, wp, setup, { onlyIfNewer: false, readHistory: 'always' });
    if (bounce) await this.notifications?.qaBounced([bounce]);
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
    /** Whose hours these are. */
    opUserId: number;
    activityId?: number;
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
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback time entry OP-${payload.workPackageId} failed: ${message}`);
      return message;
    }
    await this.refreshAfterWrite(client, payload.workPackageId);
    return null;
  }

  /** Kinds of work hours can be logged under on a ticket (Development, Testing, …). */
  async getTimeActivities(opId: number): Promise<TimeActivity[]> {
    const client = await this.getClient();
    if (!client) {
      throw new Error('ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject');
    }
    return client.getTimeActivities(opId);
  }

  /**
   * Stores the ticket as myProject has it after a change made here. The change is already saved there, so a
   * failure is only logged: reporting it would make people repeat the change. The next sync catches up.
   */
  private async refreshAfterWrite(client: OpenProjectClient, opId: number, wp?: OpWorkPackage): Promise<void> {
    try {
      await this.remapWorkPackage(client, wp?.id ? wp : await client.getWorkPackage(opId));
    } catch (error) {
      this.log.warn(`refresh OP-${opId} after a change failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async writebackComment(
    opId: number,
    commentMarkdown: string,
    actor?: { opUserId: number | null; name: string },
  ): Promise<string | null> {
    if (!this.config.openproject.writeback) {
      return 'writebackDisabled';
    }
    const own = !actor || (await this.isTokenOwner(actor.opUserId));
    return this.postActivity(opId, own ? commentMarkdown : signedComment(commentMarkdown, actor.name));
  }

  private tokenOwner?: { at: number; id: number };

  /** myProject shows everything written here as the owner of the API token. */
  private async isTokenOwner(opUserId: number | null): Promise<boolean> {
    if (!this.tokenOwner || Date.now() - this.tokenOwner.at > 10 * 60_000) {
      const client = await this.getClient();
      try {
        const me = await client?.getCurrentUser();
        if (!me) return false;
        this.tokenOwner = { at: Date.now(), id: me.id };
      } catch {
        return false;
      }
    }
    return this.tokenOwner.id === opUserId;
  }

  /** Notes on the ticket who made a change through myTask, unless myProject already shows the right name. */
  async noteActor(opId: number, actor: { opUserId: number | null; name: string }, what: string): Promise<void> {
    if (await this.isTokenOwner(actor.opUserId)) return;
    await this.postActivity(opId, actorNote(what, actor.name), { notify: false });
  }

  /** Statuses myProject lets the ticket move to next. */
  async getAllowedStatuses(opId: number): Promise<OpAllowedStatus[]> {
    const client = await this.getClient();
    if (!client) {
      throw new Error('ยังไม่ได้ตั้งค่าการเชื่อมต่อ myProject');
    }
    const wp = await client.getWorkPackage(opId);
    const { schema } = await client.getWorkPackageForm(opId, { lockVersion: wp.lockVersion ?? 0 });
    return allowedStatusesFromSchema(schema);
  }

  /** Moves a ticket to one exact myProject status, then stores it as myProject has it (dates, score, history). */
  async writebackStatus(
    opId: number,
    statusId: number,
  ): Promise<{ ok: true; status: OpAllowedStatus } | { ok: false; message: string; writebackDisabled?: boolean }> {
    if (!this.config.openproject.writeback) {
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
      const target = allowedStatusesFromSchema(schema).find((s) => s.id === statusId);
      if (!target) {
        const current = singleLink(wp._links?.['status'])?.title?.trim() || 'สถานะปัจจุบัน';
        return { ok: false, message: `myProject ไม่อนุญาตให้เปลี่ยนจาก "${current}" ไปสถานะนี้` };
      }
      const check = await client.getWorkPackageForm(opId, {
        lockVersion,
        _links: { status: { href: `/api/v3/statuses/${statusId}` } },
      });
      const validation = formValidationMessages(check.validationErrors);
      if (validation.length > 0) {
        return { ok: false, message: `myProject ไม่รับสถานะนี้: ${validation.join(' · ')}` };
      }
      const patched = await client.patchStatus(opId, statusId, lockVersion);
      await this.refreshAfterWrite(client, opId, patched);
      return { ok: true, status: target };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log.warn(`writeback status OP-${opId} failed: ${message}`);
      if (/OpenProject 409\b/.test(message)) {
        return { ok: false, message: 'ใบงานถูกแก้ใน myProject ระหว่างนี้ กรุณาลองอีกครั้ง' };
      }
      return { ok: false, message: `myProject ปฏิเสธการเปลี่ยนสถานะ: ${message}` };
    }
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

export interface LateOpeningFill {
  read: number;
  updated: number;
  changes: {
    ticketId: string;
    assigneeId: string;
    openedOn: string;
    sentOn: string | null;
    state: LateOpeningState | null;
    weekOffsetFrom: number;
    weekOffsetTo: number;
  }[];
  errors: string[];
}

function openedLate(wp: OpWorkPackage, setup: MapSetup, stored: Ticket): LateOpening | undefined {
  return lateOpeningOf(
    wp,
    { mapping: setup.mapping, personByOpUser: setup.personByOp, personTrackById: setup.personTrackById },
    stored,
  );
}

interface MapSetup {
  mapping: OpenProjectMapping;
  hoursPerMd: number;
  staging: string;
  /** Custom field holding the programmer, '' when not mapped. */
  programmerCfKey: string;
  masterRules: ReturnType<typeof buildMasterMapperRules>;
  sizingRubrics: RubricDefinition[];
  personByOp: Map<number, string>;
  allPeople: Person[];
  personTrackById: Map<string, Person['track']>;
  blockedTickets: Set<string>;
  blockedProjects: Set<string>;
  seenUnmappedOpUsers: Set<number>;
}

/** Latest approved first-due-date shift per ticket. */
async function latestApprovedShifts(db: Queryable, ticketId: string | null = null): Promise<Map<string, string>> {
  const rows = await db.query<{ ticket_id: string; shifted: string | null }>(
    `SELECT DISTINCT ON (ticket_id) ticket_id, new_first_due_on::text AS shifted
     FROM ticket_due_shifts
     WHERE status = 'APPROVED' AND ($1::text IS NULL OR ticket_id = $1)
     ORDER BY ticket_id, approved_at DESC`,
    [ticketId],
  );
  return new Map(rows.flatMap((r) => (r.shifted ? [[r.ticket_id, r.shifted.slice(0, 10)] as const] : [])));
}

/**
 * Tickets stored as open whose myProject status means closed, or the other way round: they were
 * stored before the status was renamed or its meaning changed. At most 200 a run.
 */
async function ticketsAgainstTheirStatus(db: Queryable, setup: MapSetup): Promise<number[]> {
  const known = Object.keys(setup.masterRules.statusStageMap).map((name) => name.toLowerCase());
  const rows = await db.query<{ op_id: number }>(
    `SELECT op_id FROM work_items
     WHERE source = 'openproject' AND op_id IS NOT NULL AND deleted_at IS NULL
       AND lower(trim(data->>'opStatus')) = ANY($1::text[])
       AND closed <> (lower(trim(data->>'opStatus')) = ANY($2::text[]))
     ORDER BY op_id DESC
     LIMIT 200`,
    [known, setup.masterRules.closedStatusNames],
  );
  return rows.map((row) => row.op_id);
}

/** Blocked tickets and projects, and in the `rd` stage tickets of people outside the teams in use. */
function isSkippedTicket(wp: OpWorkPackage, setup: MapSetup): boolean {
  const projectId = idFromHref(singleLink(wp._links?.['project'])?.href);
  if (setup.blockedTickets.has(String(wp.id)) || (projectId !== null && setup.blockedProjects.has(String(projectId)))) {
    return true;
  }
  // โหมด all: ซิงก์ทุกใบในโปรเจกต์ที่เลือก แม้ยังไม่แมปคน (จำ op_users_seen แทน)
  if (setup.staging !== 'rd') {
    return false;
  }
  const programmer = setup.programmerCfKey ? userIdFromLink(singleLink(wp._links?.[setup.programmerCfKey])) : null;
  const owner = programmer ?? userIdFromLink(singleLink(wp._links?.['assignee']));
  if (owner === null) {
    // Without a programmer field the sync asks myProject only for tickets assigned to the linked people.
    return !setup.programmerCfKey && setup.personByOp.size > 0;
  }
  return !setup.personByOp.has(owner);
}

/** Project identifiers the sync reads; an empty list means every project. */
function syncedProjects(settings: AppSettings): string[] {
  const chosen = settings.openprojectMapping.projects ?? [];
  const catalog = settings.openprojectProjectCatalog ?? [];
  if (chosen.length > 0 || !catalog.some((p) => p.active === false)) {
    return chosen;
  }
  return catalog.filter((p) => p.active !== false && p.identifier?.trim()).map((p) => p.identifier.trim());
}

function isProjectInScope(wp: OpWorkPackage, settings: AppSettings): boolean {
  const projects = syncedProjects(settings);
  if (projects.length === 0) {
    return true;
  }
  const projectId = idFromHref(singleLink(wp._links?.['project'])?.href);
  const entry = (settings.openprojectProjectCatalog ?? []).find((p) => p.id === projectId);
  return projects.includes(String(projectId)) || Boolean(entry && projects.includes(entry.identifier.trim()));
}

function singleLink(link: OpLink | OpLink[] | undefined): OpLink | undefined {
  return Array.isArray(link) ? link[0] : link;
}

function isOlderThanStored(updatedAt: string | null | undefined, stored: string | null | undefined): boolean {
  return Date.parse(updatedAt ?? '') < Date.parse(stored ?? '');
}

/** Without a readable time on both sides the ticket counts as newer, so it is never skipped by mistake. */
function isNewerThanStored(updatedAt: string | null | undefined, stored: string | null | undefined): boolean {
  const incoming = Date.parse(updatedAt ?? '');
  const known = Date.parse(stored ?? '');
  return Number.isNaN(incoming) || Number.isNaN(known) || incoming > known;
}
