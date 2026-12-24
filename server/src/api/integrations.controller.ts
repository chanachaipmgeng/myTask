import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Logger,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { IntegrationStatusSummary } from '../../../shared/domain/integration-status';
import {
  readGitLabStatus,
  readIntegrationStatusSummary,
  readOpenProjectStatus,
} from '../integrations/connection-status';
import { Ticket } from '../../../shared/domain/models';
import {
  extractTicketIdFromText,
  GitLabMergeRequestRaw,
  mapGitLabMergeRequests,
} from '../../../shared/domain/gitlab-mr';
import {
  GitActivityHeatmapPayload,
  buildContributionDays,
  filterGitActivityForTicket,
  gitActivityWindow,
  gitDayWindow,
  mapGitLabActivityEvents,
  isGitContribution,
  selectGitActivitySubjects,
} from '../../../shared/domain/gitlab-activity';
import {
  cleanBranchToTicketTitle,
  parseTicketIdFromBranch,
  suggestBranchNameFromTicket,
  CreateTicketFromBranchPayload,
} from '../../../shared/domain/git-branch';
import {
  findCatalogProject,
  GitRepoRole,
  projectRepoIds,
} from '../../../shared/domain/git-repo-mapping';
import {
  getGitBranchById,
  getPersonGitSummary,
  linkGitBranchToTicket,
  listGitBranches,
  listTeamGitMappings,
  setTeamGitMappings,
  upsertGitBranch,
} from '../data/git.repo';
import { scoreTicket } from '../../../shared/domain/scoring';
import { resolvePersonTeamId } from '../../../shared/domain/work-views';
import { AuthedRequest, Public, Roles } from '../auth/auth.guard';
import { ScopeContext, VisibilityScopeService } from '../auth/visibility-scope.service';
import type {
  OpCreateFormResponse,
  OpCreateTicketRequest,
  OpCreateTicketResponse,
} from '../../../shared/domain/op-create';
import { timingSafeEqualStr } from '../common/crypto';
import { stripTrailingSlashes, validateExternalUrl } from '../common/security';
import { APP_CONFIG, AppConfig } from '../config';
import {
  getPerson,
  listPeople,
  listUnmappedOpUsers,
  setPersonGitLabUsername,
  setPersonOpenProjectUser,
} from '../data/people.repo';
import type {
  GitLabUsernameCheckResult,
  GitLabUsernameFixItem,
  GitLabUsernameFixResult,
} from '../../../shared/domain/gitlab-username';
import { applyGitLabUsernameFixes, checkGitLabUsernames } from '../integrations/gitlab/gitlab-username';
import { listGitLabStatuses, missingGitLabUsernames, saveGitLabStatuses } from '../data/gitlab-status.repo';
import {
  STORE_SPAN_DAYS,
  gitEventsFromStore,
  gitEventsHistoryFrom,
  loadStoredGitEvents,
} from '../integrations/gitlab/gitlab-events-store';
import { GitLabLinkStatusItem, gitlabLinkStatus, mrsInvolving } from '../../../shared/domain/gitlab-username';
import { getMasterRegistrySnapshot } from '../data/master-registry.repo';
import {
  connectionToken,
  getConnection,
  getSettings,
  saveSettings,
  updateSettingsTransactional,
  upsertConnection,
} from '../data/settings.repo';
import {
  finishSyncRun,
  getWorkItem,
  getWorkItemByOpId,
  listSyncRuns,
  listWorkItems,
  startSyncRun,
  upsertWorkItem,
} from '../data/work-items.repo';
import { mapPool, TtlCache } from '../common/ttl-cache';
import { Db } from '../db/db.service';
import { CiStatus, GitLabClient, GitLabUserEvent } from '../integrations/gitlab/gitlab.client';
import {
  encodeGitLabBaseUrl,
  gitlabEventsCache,
  parseGitLabBaseUrl,
  pickGitLabSettings,
  resolveGitLabConnection,
} from '../integrations/gitlab/gitlab-resolver';

const gitlabPipelineCache = new TtlCache<CiStatus>(45_000);
import {
  autoMatchCustomFieldsFromSchema,
  validateMapping,
} from '../integrations/openproject/openproject.mapper';
import { resolveTicketSlaAndDueDates } from '../../../shared/domain/policy-sla';
import { todayInBangkok } from '../../../shared/domain/workflow';
import {
  archiveProjectBlocklist,
  archiveTicket,
  getSyncSourcesEnabled,
  listArchivedWorkItems,
  listSyncBlocklist,
  purgeTicket,
  restoreProjectBlocklist,
  restoreTicket,
  setSyncSourceEnabled,
} from '../data/sync-blocklist.repo';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';


/** Upper bound on repos in one create-branch call (one GitLab request pair per repo). */
const MAX_BRANCH_REPOS = 10;

interface CreateBranchRepoResult {
  repoId: string;
  repoName: string;
  status: 'created' | 'exists' | 'failed';
  ref: string;
  webUrl: string | null;
  message?: string;
}

@Controller('api')
export class IntegrationsController {
  private readonly log = new Logger(IntegrationsController.name);

  constructor(
    private readonly db: Db,
    private readonly syncService: OpenProjectSyncService,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Secret-free connection summary for every role (e.g. whether "create ticket" can work at all). */
  @Get('integrations/status')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async getIntegrationStatus(): Promise<IntegrationStatusSummary> {
    return readIntegrationStatusSummary(this.db, this.config);
  }

  @Get('integrations/openproject')
  @Roles('admin', 'lead')
  async getOpenProject() {
    const [settings, status, runs, unmapped, people] = await Promise.all([
      getSettings(this.db),
      readOpenProjectStatus(this.db, this.config),
      listSyncRuns(this.db, 'openproject', 10),
      listUnmappedOpUsers(this.db),
      listPeople(this.db, false),
    ]);
    return {
      configured: status.configured,
      enabled: status.enabled,
      writeback: this.config.openproject.writeback,
      teamStaging: this.config.openproject.teamStaging,
      baseUrl: status.baseUrl,
      hasToken: status.hasSecret,
      tokenUnreadable: status.secretUnreadable,
      mapping: settings.openprojectMapping,
      projectCatalog: settings.openprojectProjectCatalog,
      typeCatalog: settings.openprojectTypeCatalog ?? [],
      statusCatalog: settings.openprojectStatusCatalog ?? [],
      customFieldCatalog: settings.openprojectCustomFieldCatalog ?? [],
      enumerationCatalog: settings.openprojectEnumerationCatalog ?? [],
      groupCatalog: settings.openprojectGroupCatalog ?? [],
      rosterGroupIds: settings.openprojectRosterGroupIds ?? [],
      hoursPerMd: settings.hoursPerMd,
      lastRuns: runs,
      unmappedUsers: unmapped.map((row) => ({
        opUserId: row.op_user_id,
        name: row.name,
        login: row.login,
        email: row.email,
        lastSeen: row.last_seen,
      })),
      people: people.map((person) => ({
        id: person.id,
        nickname: person.nickname,
        openprojectUserId: person.openprojectUserId ?? null,
      })),
    };
  }

  @Put('integrations/openproject')
  @Roles('admin')
  async putOpenProject(
    @Body()
    body: {
      baseUrl?: string;
      token?: string;
      enabled?: boolean;
      mapping?: unknown;
      hoursPerMd?: number;
      rosterGroupIds?: number[];
    },
    @Req() req: AuthedRequest,
  ) {
    if (
      body.mapping !== undefined ||
      typeof body.hoursPerMd === 'number' ||
      body.rosterGroupIds !== undefined
    ) {
      const settings = await getSettings(this.db);
      if (body.mapping !== undefined) {
        const checked = validateMapping(body.mapping);
        if (!checked.mapping) {
          return { ok: false, errors: checked.errors };
        }
        settings.openprojectMapping = checked.mapping;
      }
      if (typeof body.hoursPerMd === 'number') {
        settings.hoursPerMd = body.hoursPerMd;
      }
      if (body.rosterGroupIds !== undefined) {
        settings.openprojectRosterGroupIds = [
          ...new Set(
            (Array.isArray(body.rosterGroupIds) ? body.rosterGroupIds : [])
              .map((v) => Number(v))
              .filter((n) => Number.isFinite(n) && n > 0)
              .map((n) => Math.floor(n)),
          ),
        ];
      }
      await saveSettings(this.db, settings, req.authUser?.person.id ?? null);
    }

    if (body.baseUrl !== undefined || body.token !== undefined || body.enabled !== undefined) {
      const existing = await getConnection(this.db, 'openproject');
      const rawUrl = body.baseUrl ?? existing?.base_url ?? this.config.openproject.url ?? '';
      const cleanBaseUrl = rawUrl
        ? validateExternalUrl(rawUrl, {
            production: this.config.production,
            allowedHosts: this.config.allowedIntegrationHosts,
            allowEmpty: true,
          })
        : '';
      await upsertConnection(this.db, {
        id: 'openproject',
        baseUrl: cleanBaseUrl,
        token: body.token === undefined ? null : body.token,
        enabled: body.enabled ?? existing?.enabled ?? true,
        updatedBy: req.authUser?.person.id ?? null,
        encKey: this.config.tokenEncKey,
      });
    }

    return this.getOpenProject();
  }

  @Post('integrations/openproject/sync')
  @Roles('admin', 'lead', 'member')
  async syncNow(@Req() req: AuthedRequest, @Body() body?: { full?: boolean }) {
    const full = Boolean(body?.full) && req.authUser?.person.access === 'admin';
    const startedBy = req.authUser?.person.id ?? null;
    if (full) {
      // A full sync reads every work package (~45+ min), longer than any proxy/browser waits.
      // Run it in the background; progress and the result are in sync_runs (/integrations).
      if (this.syncService.isRunning()) {
        return { ok: false, message: 'OpenProject sync already running' };
      }
      void this.syncService.sync('manual', startedBy, { full }).catch((err: unknown) => {
        this.log.error(`Background full OpenProject sync failed: ${err instanceof Error ? err.message : String(err)}`);
      });
      return { ok: true, started: true, full: true, message: 'เริ่มซิงก์เต็มแล้ว — ดูผลที่ประวัติการซิงก์' };
    }
    const result = await this.syncService.sync('manual', startedBy, { full });
    return { ok: result.status === 'success', ...result };
  }

  @Post('integrations/openproject/reapply-auto-sla')
  @Roles('admin')
  async reapplyAutoSla(@Req() req: AuthedRequest) {
    const settings = await getSettings(this.db);
    const autoSla = settings.openprojectMapping.autoSla;
    if (!autoSla.enabled) {
      return {
        ok: true,
        scanned: 0,
        updated: 0,
        skippedNative: 0,
        message: 'Auto-SLA ปิดอยู่',
      };
    }

    const tickets = await listWorkItems(this.db);
    const changedTickets: Ticket[] = [];
    let skippedNative = 0;

    for (const ticket of tickets) {
      const canRecomputePolicy = !ticket.policyDate || ticket.slaAutoFilled?.policy === true;
      const canRecomputeAlert = !ticket.alertDate || ticket.slaAutoFilled?.alert === true;
      const canRecomputeReceipt = !ticket.receiptDate || ticket.slaAutoFilled?.receipt === true;
      if (!canRecomputePolicy && !canRecomputeAlert) {
        skippedNative += 1;
        continue;
      }

      const resolved = resolveTicketSlaAndDueDates({
        wpDueDate: null,
        receiptDate: canRecomputeReceipt ? null : ticket.receiptDate,
        replyDate: ticket.replyDate ?? null,
        alertDate: canRecomputeAlert ? null : ticket.alertDate,
        policyDate: canRecomputePolicy ? null : ticket.policyDate,
        planDate: ticket.planDate ?? null,
        cfDueDate: ticket.cfDueDate ?? null,
        startDate: ticket.actualStartOn ?? ticket.receiptDate ?? null,
        createdDate: ticket.receiptDate ?? ticket.actualStartOn ?? null,
        ticketType: ticket.type,
        priority: ticket.priority ?? null,
        opType: ticket.opType ?? null,
        workflowStatus: ticket.workflowStatus,
        closed: ticket.closed,
        closedOn: ticket.closedOn ?? null,
        readyForQaAt: ticket.readyForQaAt ?? null,
        devDeliveredOn: ticket.devDeliveredOn ?? null,
        autoSla,
      });

      const nextReceipt = resolved.receiptDate ?? undefined;
      const nextPolicy = resolved.policyDate ?? undefined;
      const nextAlert = resolved.alertDate ?? undefined;
      // A due date without a locked first one is waiting for the Policy Date people fill in (policy-sla.ts).
      const awaitingPolicyDate = !ticket.firstDueOn && Boolean(ticket.dueOn);
      const nextFirstDueOn = awaitingPolicyDate
        ? ticket.firstDueOn
        : ticket.firstDueOn || resolved.resolvedDueOn || undefined;
      const nextDueOn =
        !ticket.dueOn || (canRecomputePolicy && ticket.policyDate && ticket.dueOn === ticket.policyDate)
          ? (resolved.resolvedDueOn ?? ticket.dueOn)
          : ticket.dueOn;
      const mergedFlags = {
        ...(resolved.slaAutoFilled?.receipt ? { receipt: true } : {}),
        ...(resolved.slaAutoFilled?.policy ? { policy: true } : {}),
        ...(resolved.slaAutoFilled?.alert ? { alert: true } : {}),
        ...(resolved.slaAutoFilled?.reply || ticket.slaAutoFilled?.reply ? { reply: true } : {}),
      };
      const nextFlags = Object.keys(mergedFlags).length > 0 ? mergedFlags : undefined;

      const flagsDiffer =
        Boolean(nextFlags?.receipt) !== Boolean(ticket.slaAutoFilled?.receipt) ||
        Boolean(nextFlags?.policy) !== Boolean(ticket.slaAutoFilled?.policy) ||
        Boolean(nextFlags?.alert) !== Boolean(ticket.slaAutoFilled?.alert) ||
        Boolean(nextFlags?.reply) !== Boolean(ticket.slaAutoFilled?.reply);

      const changed =
        nextReceipt !== ticket.receiptDate ||
        nextPolicy !== ticket.policyDate ||
        nextAlert !== ticket.alertDate ||
        nextFirstDueOn !== ticket.firstDueOn ||
        nextDueOn !== ticket.dueOn ||
        flagsDiffer;

      if (!changed) continue;
      changedTickets.push({
        ...ticket,
        receiptDate: nextReceipt,
        policyDate: nextPolicy,
        alertDate: nextAlert,
        firstDueOn: nextFirstDueOn,
        dueOn: nextDueOn,
        slaAutoFilled: nextFlags,
      });
    }

    if (changedTickets.length > 0) {
      const chunkSize = 500;
      await this.db.tx(async (tx) => {
        for (let i = 0; i < changedTickets.length; i += chunkSize) {
          const chunk = changedTickets.slice(i, i + chunkSize);
          const params: unknown[] = [];
          const tuples: string[] = [];
          for (const t of chunk) {
            params.push(t.id);
            const idIdx = params.length;
            params.push(JSON.stringify(t));
            const dataIdx = params.length;
            tuples.push(`($${idIdx}::text, $${dataIdx}::jsonb)`);
          }
          await tx.query(
            `UPDATE work_items AS w
             SET data = v.data, updated_at = now()
             FROM (VALUES ${tuples.join(', ')}) AS v(id, data)
             WHERE w.id = v.id`,
            params,
          );
        }
      });
    }

    await this.db.audit(req.authUser?.person.id ?? null, 'openproject.reapply_auto_sla', 'openproject', {
      scanned: tickets.length,
      updated: changedTickets.length,
      skippedNative,
    });

    return {
      ok: true,
      scanned: tickets.length,
      updated: changedTickets.length,
      skippedNative,
    };
  }

  @Post('integrations/openproject/sync-users')
  @Roles('admin')
  async syncUsers(@Req() req: AuthedRequest) {
    const result = await this.syncService.syncUsers(req.authUser?.person.id ?? 'manual');
    return { ok: result.errors.length === 0, ...result };
  }

  @Put('integrations/openproject/user-map')
  @Roles('admin')
  async mapUser(
    @Body() body: { personId?: string; opUserId?: number | null },
    @Req() req: AuthedRequest,
  ) {
    if (!body.personId) {
      return { ok: false, message: 'personId required' };
    }
    await setPersonOpenProjectUser(this.db, body.personId, body.opUserId ?? null);
    await this.db.audit(req.authUser?.person.id ?? null, 'openproject.user_map', body.personId, {
      opUserId: body.opUserId ?? null,
    });
    return this.getOpenProject();
  }

  @Get('sync-runs')
  @Roles('admin', 'lead')
  async syncRuns(@Query('connection') connection = 'openproject') {
    return { runs: await listSyncRuns(this.db, connection, 30) };
  }

  /** Dev helper: whether a DB-stored token decrypts (never returns the secret). */
  @Get('integrations/openproject/token-check')
  @Roles('admin')
  async tokenCheck() {
    const row = await getConnection(this.db, 'openproject');
    try {
      const token =
        this.config.openproject.token ||
        connectionToken(row, this.config.tokenEncKey, this.config.tokenEncKeyPrev);
      return { ok: Boolean(token), source: this.config.openproject.token ? 'env' : row?.token_enc ? 'db' : 'none' };
    } catch {
      return { ok: false, source: 'error' };
    }
  }

  @Get('integrations/gitlab')
  @Roles('admin', 'lead')
  async getGitLab() {
    const [status, runs] = await Promise.all([
      readGitLabStatus(this.db, this.config),
      listSyncRuns(this.db, 'gitlab', 10),
    ]);
    return {
      configured: status.configured,
      enabled: status.enabled,
      baseUrl: status.baseUrl,
      projectIds: status.projectIds,
      hasToken: status.hasSecret,
      tokenUnreadable: status.secretUnreadable,
      tokenSource: status.tokenSource,
      lastRuns: runs,
    };
  }

  /**
   * Admin tool: which stored GitLab usernames do not exist on GitLab (each costs GitLab calls on
   * /mygit and /team/time), with a suggested real username for e-mail / domain-style values.
   */
  @Get('integrations/gitlab/username-check')
  @Roles('admin')
  async gitlabUsernameCheck(): Promise<GitLabUsernameCheckResult> {
    const gitlab = await this.resolveGitLab();
    if (!gitlab) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่า GitLab (Base URL / Token)',
        checkedAt: new Date().toISOString(),
        counts: { total: 0, ok: 0, notFound: 0, empty: 0, error: 0, withSuggestion: 0 },
        rows: [],
      };
    }
    const people = await listPeople(this.db, true);
    const result = await checkGitLabUsernames(people, gitlab.client);
    await saveGitLabStatuses(this.db, result.rows);
    return result;
  }

  /** GitLab link status of every active person, from the last check (no GitLab call). */
  @Get('people/gitlab-status')
  @Roles('admin', 'lead', 'member')
  async gitlabLinkStatuses(): Promise<{ checkedAt: string | null; items: GitLabLinkStatusItem[] }> {
    const [people, stored] = await Promise.all([listPeople(this.db, true), listGitLabStatuses(this.db)]);
    const byPerson = new Map(stored.map((r) => [r.person_id, r]));
    const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : String(v));
    let checkedAt: string | null = null;
    const items = people.map((person) => {
      const last = byPerson.get(person.id);
      const status = gitlabLinkStatus(person.gitlabUsername, last);
      const at = last && status !== 'unchecked' && status !== 'empty' ? iso(last.checked_at) : null;
      if (at && (!checkedAt || at > checkedAt)) checkedAt = at;
      return { personId: person.id, username: person.gitlabUsername ?? null, status, checkedAt: at };
    });
    return { checkedAt, items };
  }

  /** Admin tool: set suggested / clear not-found GitLab usernames (all-or-nothing, audited). */
  @Post('integrations/gitlab/username-fix')
  @Roles('admin')
  async gitlabUsernameFix(
    @Body() body: { items?: GitLabUsernameFixItem[] },
    @Req() req: AuthedRequest,
  ): Promise<GitLabUsernameFixResult> {
    const gitlab = await this.resolveGitLab();
    if (!gitlab) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่า GitLab (Base URL / Token)', changed: 0, changes: [], rejected: [] };
    }
    return applyGitLabUsernameFixes(
      body?.items,
      gitlab.client,
      {
        listPeople: () => listPeople(this.db, false),
        saveUsernames: (changes) =>
          this.db.tx(async (tx) => {
            for (const c of changes) {
              await setPersonGitLabUsername(tx, c.personId, c.to);
            }
          }),
        audit: (actorId, action, target, detail) => this.db.audit(actorId, action, target, detail),
      },
      req.authUser?.person.id ?? null,
    );
  }

  @Put('integrations/gitlab')
  @Roles('admin')
  async putGitLab(
    @Body()
    body: {
      baseUrl?: string;
      projectIds?: string[];
      token?: string;
      enabled?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    const existing = await getConnection(this.db, 'gitlab');
    const prev = parseGitLabBaseUrl(existing?.base_url ?? '');
    const rawBaseUrl = stripTrailingSlashes((body.baseUrl ?? prev.baseUrl ?? this.config.gitlab.url ?? '').trim());
    const baseUrl = rawBaseUrl
      ? validateExternalUrl(rawBaseUrl, {
          production: this.config.production,
          allowedHosts: this.config.allowedIntegrationHosts,
          allowEmpty: true,
        })
      : '';
    const projectIds = (body.projectIds ?? prev.projectIds)
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    await upsertConnection(this.db, {
      id: 'gitlab',
      baseUrl: encodeGitLabBaseUrl(baseUrl, projectIds),
      token: body.token === undefined ? null : body.token,
      enabled: body.enabled ?? existing?.enabled ?? true,
      updatedBy: req.authUser?.person.id ?? null,
      encKey: this.config.tokenEncKey,
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'gitlab.config', 'gitlab', {
      baseUrl,
      projectIds,
      enabled: body.enabled ?? existing?.enabled ?? true,
    });
    return this.getGitLab();
  }

  @Post('integrations/gitlab/sync')
  @Roles('admin', 'lead', 'member')
  async syncGitLab(@Req() req: AuthedRequest) {
    const resolved = await this.resolveGitLab();
    if (!resolved) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่า GitLab URL, Project IDs หรือ API Token ในหน้า Integrations หรือ .env',
      };
    }
    const { client, projectIds } = resolved;
    if (projectIds.length === 0) {
      return {
        ok: false,
        message: 'ยังไม่ได้ตั้งค่า GitLab Project IDs ในหน้า Integrations หรือ .env',
      };
    }

    const actor = req.authUser?.person.id ?? null;
    const runId = await startSyncRun(this.db, {
      connection: 'gitlab',
      trigger: 'manual',
      startedBy: actor,
      since: null,
    });

    const errors: string[] = [];
    const rawMrs: GitLabMergeRequestRaw[] = [];
    for (const projectId of projectIds) {
      try {
        const items = await client.listMergeRequests(projectId, { state: 'merged' });
        // Approvals เฉพาะ MR ที่จับ ticketId ได้ — ลด N+1
        await mapPool(items, 4, async (mr) => {
          if (!mr.iid) return;
          const ticketHint =
            extractTicketIdFromText(mr.title) ||
            extractTicketIdFromText(mr.source_branch) ||
            extractTicketIdFromText(mr.description);
          if (!ticketHint) return;
          try {
            const approvals = await client.getMrApprovals(projectId, mr.iid);
            if (Array.isArray(approvals.approved_by)) {
              mr.approved_by = approvals.approved_by;
            }
          } catch {
            // Ignore approval fetch error per MR
          }
        });
        rawMrs.push(...items);
      } catch (err) {
        errors.push(`Project ${projectId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const mappedCommits = mapGitLabMergeRequests(rawMrs);
    const tickets = await listWorkItems(this.db);
    const byId = new Map(tickets.map((ticket) => [ticket.id.toUpperCase(), ticket]));
    let updated = 0;
    let unchanged = 0;
    const matched = [];
    const unmatched = [];

    for (const commit of mappedCommits) {
      const target = commit.ticketId ? byId.get(commit.ticketId.toUpperCase()) : undefined;
      if (!target) {
        unmatched.push({
          sha: commit.sha,
          message: commit.message,
          mergedAt: commit.mergedAt,
          ticketId: commit.ticketId,
        });
        continue;
      }
      const reviewBefore = scoreTicket(target).review;
      const peerCredit = target.estimateMd ? Math.round(target.estimateMd * 0.1 * 100) / 100 : 0;
      const nextTicket: Ticket = {
        ...target,
        reviewRounds: commit.reviewRounds,
        reopenCount: commit.reopenCount > 0 ? commit.reopenCount : target.reopenCount,
        mrLink: commit.mrLink || target.mrLink,
        reviewers: commit.reviewers || target.reviewers,
        approvedBy: commit.approvedBy || target.approvedBy,
        peerReviewCreditMd: peerCredit,
      };
      const reviewAfter = scoreTicket(nextTicket).review;
      if (
        nextTicket.reviewRounds !== target.reviewRounds ||
        nextTicket.reopenCount !== target.reopenCount ||
        nextTicket.mrLink !== target.mrLink ||
        JSON.stringify(nextTicket.approvedBy) !== JSON.stringify(target.approvedBy)
      ) {
        await upsertWorkItem(this.db, nextTicket, new Date());
        byId.set(target.id.toUpperCase(), nextTicket);
        updated += 1;
      } else {
        unchanged += 1;
      }
      matched.push({
        sha: commit.sha,
        message: commit.message,
        mergedAt: commit.mergedAt,
        ticketId: target.id,
        reviewRounds: nextTicket.reviewRounds,
        reopenCount: nextTicket.reopenCount,
        reviewBefore,
        reviewAfter,
        mrLink: nextTicket.mrLink,
      });
    }

    const status = errors.length > 0 && matched.length === 0 ? 'failed' : 'success';
    await finishSyncRun(this.db, runId, {
      status,
      added: matched.length,
      updated,
      unchanged,
      errors,
    });
    await this.db.audit(actor, 'gitlab.sync', 'gitlab', {
      runId,
      status,
      matched: matched.length,
      unmatched: unmatched.length,
      updated,
    });

    // Refresh who exists on GitLab, so people pages show it and lookups skip the missing.
    let peopleCheck: GitLabUsernameCheckResult['counts'] | null = null;
    if (errors.length === 0) {
      try {
        const checked = await checkGitLabUsernames(await listPeople(this.db, true), client);
        await saveGitLabStatuses(this.db, checked.rows);
        peopleCheck = checked.counts;
      } catch {
        peopleCheck = null;
      }
    }

    return {
      ok: status === 'success',
      runId,
      peopleCheck,
      commits: mappedCommits,
      matched,
      unmatched,
      updated,
      errors,
    };
  }

  @Get('integrations/gitlab/open-mrs')
  @Roles('admin', 'lead', 'member')
  async openMrs(
    @Query('assignedToMe') assignedToMe: string | undefined,
    @Query('includeCi') includeCiRaw: string | undefined,
    @Req() req: AuthedRequest,
    @Query('teamId') teamIdRaw?: string,
  ) {
    // Team filter: only MRs written or reviewed by that team's people (checked before any GitLab call).
    const teamId = teamIdRaw?.trim();
    let teamUsernames: string[] | null = null;
    if (teamId) {
      const ctx = await this.scope.resolve(req.authUser);
      const ids = new Set(ctx.resolveTeamAssignees(teamId) ?? []);
      teamUsernames = ctx.visiblePeople
        .filter((p) => ids.has(p.id))
        .map((p) => p.gitlabUsername?.trim() ?? '')
        .filter(Boolean);
    }
    const resolved = await this.resolveGitLab();
    if (!resolved) {
      return { source: 'offline' as const, items: [], message: 'ยังไม่ได้ตั้งค่า GitLab' };
    }
    const { client, projectIds } = resolved;
    const me = req.authUser?.person.gitlabUsername?.trim().toLowerCase() ?? '';
    const onlyMine = assignedToMe === '1' || assignedToMe === 'true';
    const includeCi = includeCiRaw === '1' || includeCiRaw === 'true';

    type OpenMrRow = {
      projectId: string;
      iid: number;
      title: string;
      webUrl: string;
      author: string;
      reviewers: string[];
      ticketId: string;
      ageHours: number;
      ciStatus: CiStatus;
      createdAt: string;
      updatedAt: string;
    };

    const items: OpenMrRow[] = [];
    const errors: string[] = [];
    const now = Date.now();

    const collect = async (projectId: string, mrs: GitLabMergeRequestRaw[]) => {
      const rows: OpenMrRow[] = [];
      for (const mr of mrs) {
        if (!mr.iid) continue;
        const reviewers = (mr.reviewers ?? [])
          .map((r) => r.username?.trim().toLowerCase())
          .filter((u): u is string => Boolean(u));
        if (onlyMine && me && !reviewers.includes(me)) {
          continue;
        }
        const createdAt = String((mr as { created_at?: string }).created_at ?? mr.merged_at ?? '');
        const updatedAt = String((mr as { updated_at?: string }).updated_at ?? createdAt);
        const ageMs = createdAt ? Math.max(0, now - new Date(createdAt).getTime()) : 0;
        rows.push({
          projectId: String(projectId),
          iid: mr.iid,
          title: (mr.title ?? '').trim() || `!${mr.iid}`,
          webUrl: (mr.web_url ?? '').trim(),
          author: String((mr as { author?: { username?: string } }).author?.username ?? ''),
          reviewers,
          ticketId:
            extractTicketIdFromText(mr.title) ||
            extractTicketIdFromText(mr.source_branch) ||
            extractTicketIdFromText(mr.description),
          ageHours: Math.round((ageMs / 3_600_000) * 10) / 10,
          ciStatus: 'unknown',
          createdAt,
          updatedAt,
        });
      }
      if (includeCi && rows.length > 0) {
        await mapPool(rows.slice(0, 40), 4, async (row) => {
          const cacheKey = `pipe:${row.projectId}:${row.iid}`;
          row.ciStatus = await gitlabPipelineCache.getOrSet(cacheKey, async () => {
            try {
              const pipelines = await client.getMrPipelines(row.projectId, row.iid);
              return GitLabClient.latestCiStatus(pipelines);
            } catch {
              return 'unknown';
            }
          });
        });
      }
      items.push(...rows);
    };

    try {
      if (onlyMine && me) {
        const mrs = await client.listOpenMergeRequests({ reviewerUsername: me });
        // Group-level API may omit project id — fall back to configured projects if empty
        if (mrs.length > 0) {
          const byProject = new Map<string, GitLabMergeRequestRaw[]>();
          for (const mr of mrs) {
            const pid = String((mr as { project_id?: number }).project_id ?? '');
            if (!pid) continue;
            const list = byProject.get(pid) ?? [];
            list.push(mr);
            byProject.set(pid, list);
          }
          for (const [pid, list] of byProject) {
            await collect(pid, list);
          }
        } else {
          for (const projectId of projectIds) {
            try {
              const mrs = await client.listMergeRequests(projectId, { state: 'opened' });
              await collect(projectId, mrs);
            } catch (err) {
              errors.push(`Project ${projectId}: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
      } else {
        for (const projectId of projectIds) {
          try {
            const mrs = await client.listMergeRequests(projectId, { state: 'opened' });
            await collect(projectId, mrs);
          } catch (err) {
            errors.push(`Project ${projectId}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    const scoped = teamUsernames ? mrsInvolving(items, teamUsernames) : items;
    scoped.sort((a, b) => b.ageHours - a.ageHours);
    return { source: 'live' as const, items: scoped, errors };
  }

  @Get('integrations/gitlab/projects')
  @Roles('admin', 'lead', 'member')
  async listGitLabProjects() {
    const resolved = await this.resolveGitLab();
    if (!resolved) {
      return { source: 'offline' as const, projects: [], message: 'ยังไม่ได้ตั้งค่า GitLab' };
    }
    try {
      const projects = await resolved.client.listProjects({ membership: true, simple: true });
      return {
        source: 'live' as const,
        projects: projects.map((p) => ({
          id: String(p.id),
          name: p.name ?? '',
          path: p.path_with_namespace ?? '',
          webUrl: p.web_url ?? '',
        })),
      };
    } catch (err) {
      return {
        source: 'error' as const,
        projects: [],
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  @Get('integrations/gitlab/branches')
  @Roles('admin', 'lead', 'member')
  async listBranches(
    @Req() req: AuthedRequest,
    @Query('personId') personId?: string,
    @Query('unmatchedOnly') unmatchedOnly?: string,
    @Query('teamId') teamId?: string,
    @Query('status') status?: string,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    if (teamId) {
      ctx.resolveTeamAssignees(teamId);
    }
    if (personId) {
      ctx.assertCanAccessPerson(personId, { selfOnlyForMember: true });
    }
    const effectivePersonId = ctx.access === 'member' ? ctx.selfId : personId;
    let branches = await listGitBranches(this.db, {
      personId: effectivePersonId,
      unmatchedOnly: unmatchedOnly === 'true',
      teamId,
      status,
    });
    if (!ctx.isAdmin && ctx.allowedPersonIds) {
      branches = branches.filter((b) => !b.personId || ctx.allowedPersonIds!.has(b.personId));
    }
    return { branches };
  }

  @Post('integrations/gitlab/sync-branches')
  @Roles('admin', 'lead', 'member')
  async syncBranches(@Req() req: AuthedRequest) {
    const gitlab = await this.resolveGitLab();
    if (!gitlab) {
      if (this.config.production) {
        return {
          ok: false,
          source: 'disabled',
          totalBranches: 0,
          unmatchedCount: 0,
          message: 'โหมด production: ปิด demo GitLab branches — ตั้ง GITLAB URL/token ก่อนซิงก์',
        };
      }
      // In offline / unconfigured mode, provide demo branches so developers & reviewers can test the workflow
      const demoBranches = [
        {
          projectId: 101,
          projectName: 'frontend/myhr-portal',
          branchName: 'feature/payment-slip-export',
          authorUsername: 'paweena',
          personId: 'paweena',
          lastCommitSha: '7f9a2b1c4e8d',
          lastCommitTitle: 'feat: add export to excel for payroll slips',
          lastCommitAt: new Date(),
          status: 'active' as const,
        },
        {
          projectId: 101,
          projectName: 'frontend/myhr-portal',
          branchName: 'fix/IMP-101-avatar-border-radius',
          authorUsername: 'kanchawee',
          personId: 'kanchawee',
          ticketId: 'IMP-101',
          lastCommitSha: '4b3c2d1e0f9a',
          lastCommitTitle: 'fix(avatar): correct border radius token',
          lastCommitAt: new Date(),
          status: 'active' as const,
        },
        {
          projectId: 102,
          projectName: 'backend/core-api',
          branchName: 'spike/ai-prompt-optimization',
          authorUsername: 'chanachai',
          personId: 'chanachai',
          lastCommitSha: '9a8b7c6d5e4f',
          lastCommitTitle: 'poc: streaming response for coach summary',
          lastCommitAt: new Date(),
          status: 'active' as const,
        },
      ];
      for (const b of demoBranches) {
        await upsertGitBranch(this.db, b);
      }
      return {
        ok: true,
        source: 'demo',
        totalBranches: demoBranches.length,
        unmatchedCount: 2,
        message: 'โหมดตัวอย่าง: ซิงก์ข้อมูลจำลอง 3 Branch (มี 2 Branch ที่ยังไม่มีใบงาน)',
      };
    }

    try {
      const people = await listPeople(this.db);
      const byUsername = new Map(
        people.filter((p) => p.gitlabUsername).map((p) => [p.gitlabUsername!.toLowerCase(), p]),
      );
      const byEmail = new Map(
        people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p]),
      );

      let totalBranches = 0;
      let unmatchedCount = 0;

      let projectList: { id: number; name?: string; path_with_namespace?: string; web_url?: string }[] = [];
      if (gitlab.projectIds.length > 0) {
        projectList = gitlab.projectIds.map((id) => ({ id: Number(id) }));
      } else {
        projectList = await gitlab.client.listProjects({ membership: true });
      }

      for (const proj of projectList) {
        try {
          const branches = await gitlab.client.listBranches(proj.id);
          const projName = proj.path_with_namespace || proj.name || `Project ${proj.id}`;

          for (const b of branches) {
            totalBranches++;
            const ticketId = parseTicketIdFromBranch(b.name);
            if (!ticketId) {
              unmatchedCount++;
            }

            const authorEmail = b.commit?.author_email?.toLowerCase();
            const authorName = b.commit?.author_name;
            // Prefer company email on the person record, then GitLab username.
            let matchedPerson =
              (authorEmail ? byEmail.get(authorEmail) : undefined) ??
              (authorName ? byUsername.get(authorName.toLowerCase()) : undefined);

            // Fallback: branch named OP-… → assignee on that ticket (covers old commits with personal email).
            if (!matchedPerson && ticketId) {
              const opNum = Number(ticketId);
              const ticket =
                (await getWorkItem(this.db, ticketId)) ??
                (await getWorkItem(this.db, `OP-${ticketId}`)) ??
                (Number.isFinite(opNum) ? await getWorkItemByOpId(this.db, opNum) : null);
              const assigneeId = ticket?.assigneeId?.trim();
              if (assigneeId) {
                matchedPerson =
                  people.find((p) => p.id === assigneeId) ??
                  (assigneeId.startsWith('op:')
                    ? people.find((p) => p.openprojectUserId === Number(assigneeId.slice(3)))
                    : undefined);
              }
            }

            await upsertGitBranch(this.db, {
              projectId: proj.id,
              projectName: projName,
              branchName: b.name,
              authorUsername: authorName,
              personId: matchedPerson?.id,
              ticketId,
              webUrl: b.web_url,
              lastCommitSha: b.commit?.short_id ?? b.commit?.id,
              lastCommitTitle: b.commit?.title,
              lastCommitAt: b.commit?.created_at,
              status: b.merged ? 'merged' : 'active',
            });
          }
        } catch {
          // Skip inaccessible projects
        }
      }

      await this.db.audit(req.authUser?.person.id ?? null, 'gitlab.sync_branches', 'gitlab', {
        totalBranches,
        unmatchedCount,
      });

      return { ok: true, totalBranches, unmatchedCount };
    } catch (err: any) {
      return { ok: false, message: `ไม่สามารถติดต่อ mygitplus ได้: ${err.message || String(err)}` };
    }
  }

  @Public()
  @Post('integrations/gitlab/webhook')
  async gitlabWebhook(@Body() payload: any, @Req() req: AuthedRequest) {
    const secret = this.config.gitlab.webhookSecret;
    const headerRaw = req.headers['x-gitlab-token'];
    const token = Array.isArray(headerRaw) ? headerRaw[0] : (headerRaw ?? '');
    if (secret) {
      if (!token || !timingSafeEqualStr(token, secret)) {
        throw new UnauthorizedException('Invalid X-Gitlab-Token');
      }
    } else if (this.config.production) {
      throw new UnauthorizedException('GITLAB_WEBHOOK_SECRET is not configured');
    }

    // Idempotency (P2 #17): GitLab redelivers on timeouts and retries; each delivery carries a
    // unique X-Gitlab-Event-UUID. Record it first and skip any delivery already processed.
    const uuidRaw = req.headers['x-gitlab-event-uuid'];
    const deliveryId = String(Array.isArray(uuidRaw) ? uuidRaw[0] : (uuidRaw ?? '')).trim().slice(0, 100);
    const eventRaw = req.headers['x-gitlab-event'];
    const event = String(Array.isArray(eventRaw) ? eventRaw[0] : (eventRaw ?? payload?.object_kind ?? '')).slice(0, 80);
    if (deliveryId) {
      const inserted = await this.db.query<{ id: string }>(
        `INSERT INTO webhook_deliveries (source, delivery_id, event) VALUES ('gitlab', $1, $2)
         ON CONFLICT (source, delivery_id) DO NOTHING RETURNING id`,
        [deliveryId, event],
      );
      if (inserted.length === 0) {
        const prior = await this.db.one<{ status: string }>(
          `SELECT status FROM webhook_deliveries WHERE source = 'gitlab' AND delivery_id = $1`,
          [deliveryId],
        );
        // A delivery that failed before may be processed again; anything else is a duplicate.
        if (prior?.status !== 'failed') {
          return { ok: true, duplicate: true };
        }
      }
    }
    const markDelivery = async (status: 'processed' | 'ignored' | 'failed', error?: string) => {
      if (!deliveryId) return;
      await this.db.query(
        `UPDATE webhook_deliveries SET status = $2, error = $3, processed_at = now()
          WHERE source = 'gitlab' AND delivery_id = $1`,
        [deliveryId, status, error ? error.slice(0, 500) : null],
      );
    };

    try {
      const result = await this.handleGitlabPush(payload);
      await markDelivery(result.ignored ? 'ignored' : 'processed');
      return result;
    } catch (error) {
      await markDelivery('failed', error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  private async handleGitlabPush(payload: any): Promise<{
    ok: true;
    ignored?: true;
    branch?: string;
    ticketId?: string | null;
    unmatched?: boolean;
  }> {
    if (!payload || payload.object_kind !== 'push') {
      return { ok: true, ignored: true };
    }

    const ref = String(payload.ref ?? '');
    if (!ref.startsWith('refs/heads/')) {
      return { ok: true, ignored: true };
    }

    const branchName = ref.replace('refs/heads/', '');
    const projectId = Number(payload.project?.id || payload.project_id);
    const projectName = String(payload.project?.path_with_namespace || payload.project?.name || `Project ${projectId}`);
    const authorUsername = payload.user_username || payload.user_name;
    const authorEmail = String(payload.user_email ?? '').trim().toLowerCase() || undefined;

    const people = await listPeople(this.db);
    // Prefer company email, then GitLab username.
    const matchedPerson =
      (authorEmail
        ? people.find((p) => p.email?.toLowerCase() === authorEmail)
        : undefined) ??
      people.find((p) => p.gitlabUsername?.toLowerCase() === authorUsername?.toLowerCase());

    const ticketId = parseTicketIdFromBranch(branchName);
    const latestCommit = Array.isArray(payload.commits) && payload.commits.length > 0
      ? payload.commits[payload.commits.length - 1]
      : null;

    await upsertGitBranch(this.db, {
      projectId,
      projectName,
      branchName,
      authorUsername,
      personId: matchedPerson?.id,
      ticketId,
      webUrl: payload.project?.web_url ? `${payload.project.web_url}/-/tree/${branchName}` : null,
      lastCommitSha: latestCommit?.id?.slice(0, 8),
      lastCommitTitle: latestCommit?.title || latestCommit?.message,
      lastCommitAt: latestCommit?.timestamp,
      status: 'active',
    });

    return {
      ok: true,
      branch: branchName,
      ticketId,
      unmatched: !ticketId,
    };
  }

  @Post('integrations/gitlab/create-branch-from-ticket')
  @Roles('admin', 'lead', 'member')
  async createBranchFromTicket(
    @Body()
    body: {
      ticketId?: string;
      /** One repo (older clients). */
      gitlabProjectId?: string | number;
      /** Several repos: the same branch is created in each (front end, API, JBoss back end, …). */
      gitlabProjectIds?: (string | number)[];
      branchName?: string;
      /** Empty → each repo's own default branch. */
      ref?: string;
      /** Admin only: create in repos not mapped to the ticket's project. */
      allowUnmappedRepo?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    const ticketId = String(body.ticketId ?? '').trim();
    const repoIds = [
      ...new Set(
        [...(Array.isArray(body.gitlabProjectIds) ? body.gitlabProjectIds : []), body.gitlabProjectId]
          .map((id) => String(id ?? '').trim())
          .filter(Boolean),
      ),
    ];
    if (!ticketId || repoIds.length === 0) {
      return { ok: false, message: 'ต้องระบุ ticketId และ repo อย่างน้อย 1 รายการ' };
    }
    if (repoIds.length > MAX_BRANCH_REPOS) {
      return { ok: false, message: `เลือกได้ไม่เกิน ${MAX_BRANCH_REPOS} repo ต่อครั้ง` };
    }

    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, ticketId);
    if (!ticket) {
      return { ok: false, message: `ไม่พบใบงาน ${ticketId}` };
    }
    ctx.assertCanAccessTicket(ticket, { allowUnassignedForMember: false });
    if (ticket.opId == null) {
      return { ok: false, message: 'ใบงานยังไม่มีรหัส OpenProject (opId) — สร้าง branch ไม่ได้' };
    }

    if (ctx.access === 'member' && ticket.assigneeId !== ctx.selfId) {
      throw new ForbiddenException('สมาชิกสร้าง branch ได้เฉพาะใบงานที่มอบหมายให้ตัวเอง');
    }

    // Repos must belong to the ticket's project once that project has repos mapped.
    const settings = await getSettings(this.db);
    const project = findCatalogProject(settings.openprojectProjectCatalog ?? [], ticket.opProject);
    const mappedRepoIds = projectRepoIds(project);
    if (mappedRepoIds.length > 0) {
      const unmappedRepoIds = repoIds.filter((id) => !mappedRepoIds.includes(id));
      if (unmappedRepoIds.length > 0 && !(ctx.isAdmin && body.allowUnmappedRepo === true)) {
        return {
          ok: false,
          unmappedRepoIds,
          message: `repo ${unmappedRepoIds.join(', ')} ไม่ได้ผูกกับโปรเจกต์ ${project?.name ?? ticket.opProject} — ผูก repo ที่หน้าโปรเจกต์ก่อน`,
        };
      }
    }

    let branchName = String(body.branchName ?? '').trim();
    if (!branchName) {
      try {
        branchName = suggestBranchNameFromTicket({
          opId: ticket.opId,
          title: ticket.title ?? ticket.module,
          type: ticket.opType ?? ticket.type,
        });
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        };
      }
    }

    const parsedId = parseTicketIdFromBranch(branchName);
    if (parsedId !== String(ticket.opId)) {
      return {
        ok: false,
        message: `ชื่อ branch ต้องมีรหัส OP-${ticket.opId} เพื่อให้จับคู่ใบงานได้ (ตอนนี้จับได้: ${parsedId ?? 'ไม่มี'})`,
      };
    }

    const gitlab = await this.resolveGitLab();
    if (!gitlab) {
      return { ok: false, message: 'ยังไม่ได้ตั้งค่า GitLab — ตั้งค่าที่หน้าเชื่อมต่อระบบก่อนสร้าง branch' };
    }

    const requestedRef = String(body.ref ?? '').trim();
    const results: CreateBranchRepoResult[] = [];
    for (const repoId of repoIds) {
      let repoName = repoId;
      let numericRepoId = Number(repoId) || 0;
      let ref = requestedRef;
      let repoWebUrl: string | null = null;
      try {
        const repo = await gitlab.client.getProject(repoId);
        repoName = repo.path_with_namespace || repo.name || repoId;
        numericRepoId = Number(repo.id) || numericRepoId;
        repoWebUrl = repo.web_url ?? null;
        if (!ref) ref = (repo.default_branch || '').trim();
      } catch {
        // Fall back to the id and "main" below; createBranch reports a real failure.
      }
      if (!ref) ref = 'main';

      const fallbackUrl = repoWebUrl
        ? `${repoWebUrl.replace(/\/+$/, '')}/-/tree/${encodeURIComponent(branchName)}`
        : `${gitlab.baseUrl.replace(/\/+$/, '')}/${repoId}/-/tree/${encodeURIComponent(branchName)}`;

      let status: CreateBranchRepoResult['status'];
      let created: Awaited<ReturnType<typeof gitlab.client.createBranch>> | null = null;
      let message: string | undefined;
      try {
        created = await gitlab.client.createBranch(repoId, { branch: branchName, ref });
        status = 'created';
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
        status = /already exists/i.test(message) ? 'exists' : 'failed';
      }

      const webUrl = created?.web_url || fallbackUrl;
      if (status !== 'failed' && numericRepoId > 0) {
        await upsertGitBranch(this.db, {
          projectId: numericRepoId,
          projectName: repoName,
          branchName: created?.name || branchName,
          authorUsername: req.authUser?.person.gitlabUsername ?? req.authUser?.person.id ?? null,
          personId: req.authUser?.person.id ?? null,
          ticketId: ticket.id,
          webUrl,
          lastCommitSha: created?.commit?.short_id ?? created?.commit?.id ?? null,
          lastCommitTitle: created?.commit?.title ?? null,
          lastCommitAt: created ? (created.commit?.created_at ?? new Date().toISOString()) : null,
          status: created ? (created.merged ? 'merged' : 'active') : undefined,
        });
      }
      results.push({
        repoId,
        repoName,
        status,
        ref,
        webUrl: status === 'failed' ? null : webUrl,
        message: status === 'exists' ? 'มี branch ชื่อนี้อยู่แล้ว — ผูกกับใบงานให้แทน' : message,
      });
    }

    const succeeded = results.filter((r) => r.status !== 'failed');
    await this.db.audit(
      req.authUser?.person.id ?? null,
      'gitlab.create_branch_from_ticket',
      ticket.id,
      {
        branchName,
        repos: results.map((r) => ({ repoId: r.repoId, status: r.status, ref: r.ref })),
        unmappedAllowed: body.allowUnmappedRepo === true && ctx.isAdmin,
        source: 'live',
      },
    );

    const failed = results.filter((r) => r.status === 'failed');
    return {
      ok: succeeded.length > 0,
      partial: succeeded.length > 0 && failed.length > 0,
      source: 'live' as const,
      branchName,
      results,
      webUrl: succeeded[0]?.webUrl ?? null,
      ref: succeeded[0]?.ref,
      message:
        failed.length > 0
          ? failed.map((r) => `${r.repoName}: ${r.message ?? 'ไม่สำเร็จ'}`).join(' · ')
          : undefined,
    };
  }

  @Post('integrations/openproject/create-from-branch')
  @Roles('admin', 'lead', 'member')
  async createTicketFromBranch(
    @Body() body: CreateTicketFromBranchPayload,
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    if (ctx.access === 'member' && body.assigneePersonId && body.assigneePersonId !== ctx.selfId) {
      throw new ForbiddenException('สมาชิกสร้างใบงานจาก branch ได้เฉพาะสำหรับตนเอง');
    }
    if (body.assigneePersonId) {
      ctx.assertCanAccessPerson(body.assigneePersonId);
    }
    if (body.branchId != null && !ctx.isAdmin) {
      const branchRow = await getGitBranchById(this.db, Number(body.branchId));
      if (branchRow?.personId) {
        ctx.assertCanAccessPerson(branchRow.personId, { selfOnlyForMember: true });
      }
    }

    // Creates a real work package on myProject, so it obeys the same switch as create-ticket.
    if (!this.config.openproject.writeback) {
      return {
        ok: false,
        writebackDisabled: true,
        message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false) — สร้างใบงานบน myProject ไม่ได้',
      };
    }

    const opClient = await this.syncService.getClient();
    if (!opClient) {
      return { ok: false, message: 'ไม่ได้ตั้งค่าการเชื่อมต่อ myProject (OpenProject)' };
    }

    const settings = await getSettings(this.db);
    if (!ctx.isAdmin && ctx.allowedTeams !== null) {
      const catalog = settings.openprojectProjectCatalog ?? [];
      const targetProj = catalog.find(
        (p) => String(p.id) === String(body.projectId) || p.identifier === String(body.projectId),
      );
      if (
        targetProj &&
        (targetProj.assignedTeamIds ?? []).length > 0 &&
        !(targetProj.assignedTeamIds ?? []).some((t) => ctx.allowedTeams!.includes(t))
      ) {
        throw new ForbiddenException('ไม่มีสิทธิ์สร้างใบงานในโปรเจกต์นอกขอบเขตทีม');
      }
    }
    let assigneeOpId: number | undefined;
    const effectiveAssigneeId = ctx.access === 'member' ? ctx.selfId : body.assigneePersonId;

    if (effectiveAssigneeId) {
      const person = await getPerson(this.db, effectiveAssigneeId);
      if (person?.openprojectUserId) {
        assigneeOpId = person.openprojectUserId;
      }
    }

    const hoursPerMd = settings.hoursPerMd || 6;
    const estimatedHours = (body.estimateMd ?? 1) * hoursPerMd;
    const today = todayInBangkok();
    const mapping = settings.openprojectMapping;
    const masterSnapshot = await getMasterRegistrySnapshot(this.db, { activeOnly: false });
    const matchedType = body.typeId != null
      ? masterSnapshot.types.find((t) => t.opTypeId === Number(body.typeId))
      : undefined;
    const matchedPriority =
      (body.priorityId != null
        ? masterSnapshot.priorities.find((p) => p.opPriorityId === Number(body.priorityId))
        : undefined) ??
      (body.priority
        ? masterSnapshot.priorities.find(
            (p) => p.name.trim().toLowerCase() === body.priority!.trim().toLowerCase(),
          )
        : undefined) ??
      masterSnapshot.priorities.find((p) => p.isDefault);

    const sla = resolveTicketSlaAndDueDates({
      startDate: today,
      createdDate: today,
      ticketType: matchedType?.scoringCategory ?? 'Feature',
      priority: matchedPriority?.name ?? body.priority ?? null,
      opType: matchedType?.name ?? null,
      closed: false,
      autoSla: mapping.autoSla,
    });
    const cfPayload: Record<string, string | null | undefined> = {};
    if (mapping.customFields.receiptDate && sla.receiptDate) {
      cfPayload[mapping.customFields.receiptDate] = sla.receiptDate;
    }
    if (mapping.customFields.alertDate && sla.alertDate) {
      cfPayload[mapping.customFields.alertDate] = sla.alertDate;
    }
    if (mapping.customFields.policyDate && sla.policyDate) {
      cfPayload[mapping.customFields.policyDate] = sla.policyDate;
    }

    try {
      const wp = await opClient.createWorkPackage(body.projectId, {
        subject: body.subject,
        description: body.description ?? `สร้างจาก Git Branch: ${body.branchName}`,
        typeId: body.typeId,
        priorityId: matchedPriority?.opPriorityId ?? body.priorityId,
        assigneeId: assigneeOpId,
        estimatedHours,
        startDate: today,
        dueDate: sla.resolvedDueOn,
        customFields: cfPayload,
      });

      if (body.branchId) {
        await linkGitBranchToTicket(this.db, body.branchId, String(wp.id));
      }

      await this.db.audit(req.authUser?.person.id ?? null, 'openproject.create_from_branch', String(wp.id), {
        branchName: body.branchName,
        projectId: body.projectId,
        subject: body.subject,
        ticketId: wp.id,
      });

      return {
        ok: true,
        ticketId: String(wp.id),
        subject: wp.subject,
        branchId: body.branchId,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Non-admins may only create in catalog projects assigned to one of their teams (or unassigned ones). */
  private async assertProjectInScope(ctx: ScopeContext, projectId: string | number): Promise<void> {
    if (ctx.isAdmin || ctx.allowedTeams === null) {
      return;
    }
    const settings = await getSettings(this.db);
    const target = (settings.openprojectProjectCatalog ?? []).find(
      (p) => String(p.id) === String(projectId) || p.identifier === String(projectId),
    );
    const teams = target?.assignedTeamIds ?? [];
    if (teams.length > 0 && !teams.some((t) => ctx.allowedTeams!.includes(t))) {
      throw new ForbiddenException('ไม่มีสิทธิ์สร้างใบงานในโปรเจกต์นอกขอบเขตทีม');
    }
  }

  @Post('integrations/openproject/create-form')
  @Roles('admin', 'manager', 'lead', 'member')
  async getOpCreateForm(
    @Body() body: { projectId?: string | number; typeId?: number | null },
    @Req() req: AuthedRequest,
  ): Promise<OpCreateFormResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const writeback = this.config.openproject.writeback;
    const assigneeLocked = ctx.access === 'member';
    const empty = {
      writeback,
      assigneeLocked,
      types: [],
      priorities: [],
      defaultPriorityId: null,
      supports: {
        programmer: false,
        receiptDate: false,
        alertDate: false,
        policyDate: false,
        estimatedTime: false,
        startDate: false,
        dueDate: false,
      },
      extraFields: [],
      slaContext: null,
    };
    const projectId = String(body?.projectId ?? '').trim();
    if (!projectId || !/^[\w-]{1,100}$/.test(projectId)) {
      throw new BadRequestException('projectId ไม่ถูกต้อง');
    }
    await this.assertProjectInScope(ctx, projectId);
    const typeId = body.typeId != null && Number.isInteger(Number(body.typeId)) ? Number(body.typeId) : null;
    try {
      const { info, slaContext } = await this.syncService.getCreateFormInfo(projectId, typeId);
      return { ok: true, writeback, assigneeLocked, ...info, slaContext };
    } catch (error) {
      return {
        ok: false,
        message: `โหลดฟอร์มจาก myProject ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`,
        ...empty,
      };
    }
  }

  @Post('integrations/openproject/create-ticket')
  @Roles('admin', 'manager', 'lead', 'member')
  async createOpTicket(
    @Body() body: OpCreateTicketRequest,
    @Req() req: AuthedRequest,
  ): Promise<OpCreateTicketResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('body required');
    }
    const projectId = String(body.projectId ?? '').trim();
    if (!projectId || !/^[\w-]{1,100}$/.test(projectId)) {
      throw new BadRequestException('projectId ไม่ถูกต้อง');
    }
    if (!Number.isInteger(Number(body.typeId))) {
      throw new BadRequestException('typeId ไม่ถูกต้อง');
    }
    if (body.extraFields != null && (typeof body.extraFields !== 'object' || Array.isArray(body.extraFields))) {
      throw new BadRequestException('extraFields ต้องเป็น object');
    }
    await this.assertProjectInScope(ctx, projectId);

    const assigneeId = ctx.access === 'member' ? ctx.selfId : (body.assigneePersonId || '').trim() || null;
    if (ctx.access === 'member' && body.assigneePersonId && body.assigneePersonId !== ctx.selfId) {
      throw new ForbiddenException('สมาชิกสร้างใบงานได้เฉพาะที่ตนเองรับผิดชอบ');
    }
    const programmerId = (body.programmerPersonId || '').trim() || null;
    const resolveOpUser = async (personId: string | null, label: string): Promise<number | null> => {
      if (!personId) return null;
      if (personId !== ctx.selfId) ctx.assertCanAccessPerson(personId);
      const person = await getPerson(this.db, personId);
      if (!person) throw new BadRequestException(`ไม่พบ${label}`);
      if (!person.openprojectUserId) {
        throw new BadRequestException(`${label} (${person.nickname || person.fullName}) ยังไม่ได้ผูกบัญชี myProject`);
      }
      return person.openprojectUserId;
    };
    const assigneeOpId = await resolveOpUser(assigneeId, 'ผู้รับผิดชอบ');
    const programmerOpId = await resolveOpUser(programmerId, 'Programmer');

    const dryRun = body.dryRun === true;
    const result = await this.syncService.createTicketFromForm(
      { ...body, projectId },
      { assigneeOpId, programmerOpId },
      { dryRun },
    );
    if (result.ok && !dryRun && result.ticketId) {
      await this.db.audit(ctx.selfId, 'openproject.create_ticket', result.ticketId, {
        opId: result.opId,
        projectId,
        typeId: Number(body.typeId),
        subject: String(body.subject ?? '').slice(0, 255),
        autoFilled: result.autoFilled ?? [],
      });
      const self = result.opId && ctx.selfId ? await getPerson(this.db, ctx.selfId) : null;
      if (self && result.opId) {
        const actor = { opUserId: self.openprojectUserId ?? null, name: self.fullName || self.nickname };
        await this.syncService.noteActor(result.opId, actor, 'เปิดใบงาน');
      }
    }
    return result;
  }

  @Get('integrations/gitlab/person/:personId')
  async personGitSummary(
    @Param('personId') personId: string,
    @Req() req: AuthedRequest,
    @Query('ticketId') ticketId?: string,
    @Query('days') daysRaw?: string,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    ctx.assertCanAccessPerson(personId);
    const summary = await getPersonGitSummary(this.db, personId);
    const person = await getPerson(this.db, personId);
    const days = Math.min(365, Math.max(7, Number(daysRaw) || 90));
    const empty = {
      summary,
      events: [] as ReturnType<typeof mapGitLabActivityEvents>,
      source: 'offline' as const,
      message: undefined as string | undefined,
    };
    const gitlabUsername = person?.gitlabUsername?.trim();
    if (!gitlabUsername) {
      return { ...empty, message: 'ยังไม่ได้ผูก GitLab username ของพนักงานคนนี้' };
    }

    if ((await missingGitLabUsernames(this.db)).has(gitlabUsername.toLowerCase())) {
      return { ...empty, message: `ไม่พบ ${gitlabUsername} ใน mygitplus (ตรวจล่าสุด) จึงข้ามการดึงกิจกรรม Git` };
    }
    const resolved = await this.resolveGitLab();
    if (!resolved) {
      return { ...empty, message: 'ยังไม่ได้ตั้งค่า GitLab' };
    }

    const window = gitDayWindow(days);

    try {
      const openMrs = await resolved.client.listOpenMergeRequests({
        authorUsername: gitlabUsername,
        perPage: 50,
      });
      summary.openMrsCount = openMrs.length;

      // The same stored copy as the heatmap; only a window wider than it keeps is read from GitLab.
      let rawEvents: GitLabUserEvent[];
      let historyFrom: string | undefined;
      if (days <= STORE_SPAN_DAYS) {
        const stored = await loadStoredGitEvents(this.db, [gitlabUsername]);
        const fromStore = await gitEventsFromStore(
          this.db,
          resolved.client,
          gitlabUsername,
          window,
          stored.get(gitlabUsername.toLowerCase()),
        );
        rawEvents = fromStore.events;
        historyFrom = fromStore.historyFrom;
      } else {
        rawEvents = await gitlabEventsCache.getOrSet(
          `person-events:${gitlabUsername}:${days}`,
          () => resolved.client.getUserEvents(gitlabUsername, { after: window.after, before: window.before, perPage: 100 }),
          60_000,
        );
        historyFrom = gitEventsHistoryFrom(rawEvents, window.after);
      }
      let events = mapGitLabActivityEvents(rawEvents);
      const filterTicket = (ticketId ?? '').trim();
      if (filterTicket) {
        let opId: number | null = null;
        const byId = await getWorkItem(this.db, filterTicket);
        if (byId?.opId != null) {
          opId = byId.opId;
        } else {
          const numeric = Number(filterTicket.replace(/^OP-/i, ''));
          if (Number.isFinite(numeric) && numeric > 0) {
            const byOp = await getWorkItemByOpId(this.db, numeric);
            opId = byOp?.opId ?? numeric;
          }
        }
        events = filterGitActivityForTicket(events, filterTicket, opId);
      }

      return {
        summary,
        events,
        source: 'live' as const,
        ...(historyFrom && historyFrom > window.from ? { historyFrom } : {}),
      };
    } catch (err) {
      return {
        ...empty,
        summary,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Daily GitLab/mygitplus events for the signed-in person or their visible team.
   * Empty when GitLab is not configured or nobody has activity — no placeholder counts.
   */
  @Get('integrations/gitlab/activity-heatmap')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async gitActivityHeatmap(
    @Req() req: AuthedRequest,
    @Query('scope') scopeRaw?: string,
    @Query('teamId') teamIdRaw?: string,
    @Query('days') daysRaw?: string,
    @Query('refresh') refreshRaw?: string,
  ): Promise<GitActivityHeatmapPayload> {
    const forceRefresh = refreshRaw === '1' || refreshRaw === 'true';
    const ctx = await this.scope.resolve(req.authUser);
    const scope = scopeRaw === 'team' ? 'team' : 'self';
    const window = gitActivityWindow(Number(daysRaw) || 84);
    const requestedTeamId = (teamIdRaw ?? '').trim();
    const self = ctx.allPeople.find((person) => person.id === ctx.selfId);
    const selfTeamId = self ? resolvePersonTeamId(self) : '';
    if (scope === 'team' && requestedTeamId && ctx.access !== 'member') {
      ctx.resolveTeamAssignees(requestedTeamId);
    }
    const missing = await missingGitLabUsernames(this.db);
    const selected = selectGitActivitySubjects({
      scope,
      access: ctx.access,
      selfId: ctx.selfId,
      selfTeamId,
      requestedTeamId,
      visibleIds: ctx.allowedPersonIds,
      people: ctx.allPeople.map((person) => ({
        id: person.id,
        nickname: person.nickname,
        teamId: resolvePersonTeamId(person),
        // A username last found missing on GitLab counts as unbound: no lookup.
        gitlabUsername: missing.has((person.gitlabUsername ?? '').trim().toLowerCase()) ? null : person.gitlabUsername,
        active: person.active,
      })),
    });
    if (selected.denied) {
      throw new ForbiddenException('ไม่มีสิทธิ์ดูกิจกรรม Git นอกทีมของตนเอง');
    }

    const base: GitActivityHeatmapPayload = {
      source: 'offline',
      configured: false,
      from: window.from,
      to: window.to,
      days: window.days,
      scope,
      unboundCount: selected.unboundCount,
      failedCount: 0,
      matchedCount: selected.matchedCount,
      shownCount: 0,
      truncated: selected.truncated,
      series: [],
    };

    const resolved = await this.resolveGitLab();
    if (!resolved) {
      return {
        ...base,
        message: 'ยังไม่ได้ตั้งค่า GitLab (mygitplus) จึงยังไม่มีข้อมูลกิจกรรม',
      };
    }
    if (selected.subjects.length === 0) {
      return {
        ...base,
        configured: true,
        message:
          selected.unboundCount > 0
            ? 'ยังไม่ได้ผูก GitLab username จึงยังไม่มีข้อมูลกิจกรรม'
            : 'ยังไม่มีข้อมูลกิจกรรม Git จาก mygitplus',
      };
    }

    let failedCount = 0;
    let notFoundCount = 0;
    // Stored copy first (gitlab_user_events, refreshed by the worker and in the background when old);
    // only people never fetched before cost GitLab calls here. Unknown usernames are negative-cached.
    const stored = await loadStoredGitEvents(
      this.db,
      selected.subjects.map((person) => person.gitlabUsername),
    );
    const fetchedTimes: string[] = [];
    const historyFromDays: string[] = [];
    let staleCount = 0;
    const series = await mapPool(selected.subjects, 8, async (person) => {
      const username = person.gitlabUsername;
      try {
        const fromStore = await gitEventsFromStore(
          this.db,
          resolved.client,
          username,
          { after: window.after, before: window.before },
          stored.get(username.trim().toLowerCase()),
          { force: forceRefresh },
        );
        fetchedTimes.push(fromStore.fetchedAt);
        if (fromStore.stale) staleCount += 1;
        if (fromStore.historyFrom) historyFromDays.push(fromStore.historyFrom);
        const rawEvents = fromStore.events;
        const days = buildContributionDays(
          mapGitLabActivityEvents(rawEvents).filter(isGitContribution),
          window.days,
          window.to,
        );
        const total = days.reduce((sum, day) => sum + day.count, 0);
        return {
          ok: true as const,
          notFound: false,
          row: { personId: person.id, nickname: person.nickname, total, days },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const is404 = /\bGitLab 404\b/.test(msg);
        const isAuthError = /\bGitLab (401|403)\b/.test(msg);
        return { ok: false as const, notFound: is404, authError: isAuthError, row: null };
      }
    });

    const hasAuthError = series.some((item) => !item.ok && 'authError' in item && item.authError);
    if (hasAuthError) {
      return {
        ...base,
        configured: false,
        message: 'Token GitLab (mygitplus) หมดอายุหรือยังไม่พร้อมใช้งาน — กรุณาอัปเดต Token ใน Integrations',
      };
    }

    const rows = series.flatMap((item) => {
      if (!item.ok || !item.row) {
        if (item.notFound) {
          notFoundCount += 1;
        } else {
          failedCount += 1;
        }
        return [];
      }
      return [item.row];
    });
    const activityTotal = rows.reduce((sum, row) => sum + row.total, 0);
    const message =
      rows.length === 0
        ? failedCount === 0 && notFoundCount > 0
          ? 'ไม่พบบัญชี GitLab นี้บน mygitplus (ตรวจสอบการผูก GitLab username)'
          : 'โหลดกิจกรรม Git จาก mygitplus ไม่สำเร็จ'
        : activityTotal === 0
          ? 'ยังไม่มีกิจกรรม Git จาก mygitplus ในช่วงนี้'
          : undefined;

    return {
      source: rows.length > 0 ? 'live' : 'offline',
      configured: true,
      ...(message ? { message } : {}),
      from: window.from,
      to: window.to,
      days: window.days,
      scope,
      unboundCount: selected.unboundCount + notFoundCount,
      failedCount,
      matchedCount: selected.matchedCount,
      shownCount: selected.subjects.length,
      truncated: selected.truncated,
      series: rows,
      ...(fetchedTimes.length ? { fetchedAt: fetchedTimes.sort()[0] } : {}),
      refreshing: staleCount > 0,
      ...(historyFromDays.length ? { historyFrom: historyFromDays.sort().at(-1) } : {}),
    };
  }

  @Get('org/teams/git-mappings')
  @Roles('admin', 'lead')
  async getTeamGitMappings() {
    const mappings = await listTeamGitMappings(this.db);
    return { mappings };
  }

  @Put('org/teams/git-mappings')
  @Roles('admin')
  async saveTeamGitMappings(
    @Body() body: { teamId: string; projects: { id: number; name: string }[] },
    @Req() req: AuthedRequest,
  ) {
    if (!body.teamId || !Array.isArray(body.projects)) {
      return { ok: false, message: 'ข้อมูลไม่ถูกต้อง' };
    }
    await this.db.tx((tx) => setTeamGitMappings(tx, body.teamId, body.projects));
    await this.db.audit(req.authUser?.person.id ?? null, 'teams.update_git_mappings', body.teamId, {
      projectCount: body.projects.length,
    });
    return { ok: true };
  }

  @Post('integrations/openproject/discover-fields')
  @Roles('admin', 'lead')
  async discoverOpenProjectFields(@Req() req: AuthedRequest) {
    const client = await this.syncService.getClient();
    if (!client) {
      return {
        ok: false,
        fields: [],
        suggested: {},
        message: 'ยังไม่ได้ตั้งค่า URL / Token ของ myProject (OpenProject)',
      };
    }
    try {
      const fields = await client.discoverCustomFieldsFromSchemas(40);
      const suggested = autoMatchCustomFieldsFromSchema(fields);
      const settings = await getSettings(this.db);
      settings.openprojectCustomFieldCatalog = fields.map((f) => ({
        key: f.key,
        name: f.name,
        type: f.type,
        ...(f.sampleWpType ? { sampleWpType: f.sampleWpType } : {}),
        ...(f.options?.length ? { options: f.options } : {}),
      }));
      await saveSettings(this.db, settings, req.authUser?.person.id ?? null);
      await this.db.audit(req.authUser?.person.id ?? null, 'openproject.discover_fields', 'openproject', {
        fieldCount: fields.length,
        suggested,
      });
      return {
        ok: true,
        fields,
        suggested,
      };
    } catch (err) {
      return {
        ok: false,
        fields: [],
        suggested: {},
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private readonly avatarCache = new Map<
    number,
    { ok: boolean; contentType: string; bytes: Buffer | null; expiresAt: number }
  >();
  private avatarCacheBytes = 0;

  private setAvatarCache(
    opUserId: number,
    entry: { ok: boolean; contentType: string; bytes: Buffer | null; expiresAt: number },
  ): void {
    const prev = this.avatarCache.get(opUserId);
    if (prev?.bytes) {
      this.avatarCacheBytes = Math.max(0, this.avatarCacheBytes - prev.bytes.length);
      this.avatarCache.delete(opUserId);
    }
    const nextBytes = entry.bytes?.length ?? 0;
    if (nextBytes > 1_048_576) {
      return;
    }
    this.avatarCache.set(opUserId, entry);
    this.avatarCacheBytes += nextBytes;

    while (this.avatarCache.size > 200 || this.avatarCacheBytes > 20 * 1024 * 1024) {
      const oldestKey = this.avatarCache.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.avatarCache.get(oldestKey);
      if (evicted?.bytes) {
        this.avatarCacheBytes = Math.max(0, this.avatarCacheBytes - evicted.bytes.length);
      }
      this.avatarCache.delete(oldestKey);
    }
  }

  @Get('integrations/openproject/users/:opUserId/avatar')
  async proxyOpenProjectUserAvatar(
    @Param('opUserId') opUserIdRaw: string,
    @Res() res: Response,
  ) {
    const opUserId = Number(opUserIdRaw);
    if (!Number.isInteger(opUserId) || opUserId <= 0) {
      res.status(400).end();
      return;
    }
    const now = Date.now();
    const cached = this.avatarCache.get(opUserId);
    if (cached && cached.expiresAt > now) {
      if (!cached.ok || !cached.bytes) {
        res.setHeader('Cache-Control', 'private, max-age=7200');
        res.status(204).end();
        return;
      }
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.status(200).send(cached.bytes);
      return;
    }

    const client = await this.syncService.getClient();
    if (!client) {
      this.setAvatarCache(opUserId, {
        ok: false,
        contentType: 'text/plain',
        bytes: null,
        expiresAt: now + 30 * 60_000,
      });
      res.setHeader('Cache-Control', 'private, max-age=1800');
      res.status(204).end();
      return;
    }
    try {
      const fetched = await client.fetchUserAvatar(opUserId);
      const ctype = (fetched.contentType || 'image/jpeg').toLowerCase();
      const safeType = ctype.startsWith('image/') && !ctype.includes('svg');
      const withinLimit = Boolean(fetched.bytes && fetched.bytes.length <= 1_048_576);
      const isOk = Boolean(fetched.ok && fetched.bytes && safeType && withinLimit);
      this.setAvatarCache(opUserId, {
        ok: isOk,
        contentType: isOk ? ctype : 'text/plain',
        bytes: isOk ? fetched.bytes : null,
        expiresAt: now + (isOk ? 60 * 60_000 : 30 * 60_000),
      });
      if (!isOk) {
        res.setHeader('Cache-Control', 'private, max-age=1800');
        res.status(204).end();
        return;
      }
      res.setHeader('Content-Type', ctype);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.status(200).send(fetched.bytes);
    } catch {
      this.setAvatarCache(opUserId, {
        ok: false,
        contentType: 'text/plain',
        bytes: null,
        expiresAt: now + 30 * 60_000,
      });
      res.setHeader('Cache-Control', 'private, max-age=1800');
      res.status(204).end();
    }
  }

  @Post('integrations/openproject/discovery')
  @Roles('admin')
  async openProjectDiscovery(@Req() req: AuthedRequest) {
    const client = await this.syncService.getClient();
    if (!client) {
      return {
        source: 'offline' as const,
        projects: [],
        statuses: [],
        types: [],
        groups: [],
        enumerations: [],
        customFields: [],
        message: 'ยังไม่ได้ตั้งค่า OpenProject',
      };
    }
    try {
      const [projects, statuses, types, groups, enumerations, customFields] = await Promise.all([
        client.listProjects(),
        client.listStatuses(),
        client.listTypes(),
        client.listGroups().catch(() => []),
        client.listEnumerations().catch(() => []),
        client.discoverCustomFieldsFromSchemas(40).catch(() => []),
      ]);

      const groupCatalog: { id: number; name: string; memberCount?: number }[] = [];
      for (const g of groups) {
        let memberCount: number | undefined;
        try {
          memberCount = (await client.listGroupMemberUserIds(g.id)).length;
        } catch {
          memberCount = undefined;
        }
        groupCatalog.push({
          id: g.id,
          name: (g.name ?? `Group ${g.id}`).trim(),
          ...(memberCount != null ? { memberCount } : {}),
        });
      }

      let mergedCatalog: {
        id: number;
        identifier: string;
        name: string;
        active: boolean;
        assignedTeamIds: string[];
        gitRepoIds: string[];
        gitRepoNames: string[];
        gitRepoRoles: Record<string, GitRepoRole>;
      }[] = [];

      const savedSettings = await updateSettingsTransactional(
        this.db,
        (settings) => {
          const existingList = settings.openprojectProjectCatalog ?? [];
          const existingByIdentifier = new Map(existingList.map((p) => [p.identifier, p]));
          const existingById = new Map(existingList.map((p) => [p.id, p]));
          const seenIds = new Set<number>();

          const catalog = projects
            .filter((p) => p.identifier)
            .map((p) => {
              seenIds.add(p.id);
              const existing = existingByIdentifier.get(p.identifier ?? '') ?? existingById.get(p.id);
              return {
                id: p.id,
                identifier: p.identifier ?? '',
                name: p.name ?? p.identifier ?? '',
                active: existing !== undefined ? existing.active : (p.active ?? true),
                assignedTeamIds: existing?.assignedTeamIds ?? [],
                gitRepoIds: existing?.gitRepoIds ?? [],
                gitRepoNames: existing?.gitRepoNames ?? [],
                gitRepoRoles: existing?.gitRepoRoles ?? {},
              };
            });
          for (const prev of existingList) {
            if (!seenIds.has(prev.id)) {
              catalog.push({
                id: prev.id,
                identifier: prev.identifier,
                name: prev.name,
                active: prev.active,
                assignedTeamIds: prev.assignedTeamIds ?? [],
                gitRepoIds: prev.gitRepoIds ?? [],
                gitRepoNames: prev.gitRepoNames ?? [],
                gitRepoRoles: prev.gitRepoRoles ?? {},
              });
            }
          }
          mergedCatalog = catalog;
          settings.openprojectProjectCatalog = catalog;
          settings.openprojectTypeCatalog = types
            .filter((t) => t.name?.trim())
            .map((t) => ({
              id: t.id,
              name: (t.name ?? '').trim(),
              ...(t.color ? { color: t.color } : {}),
              isMilestone: Boolean(t.isMilestone),
            }));
          settings.openprojectStatusCatalog = statuses
            .filter((s) => s.name?.trim())
            .map((s) => ({
              id: s.id,
              name: (s.name ?? '').trim(),
              isClosed: Boolean(s.isClosed),
              ...(s.color ? { color: s.color } : {}),
            }));
          settings.openprojectEnumerationCatalog = enumerations
            .filter((e) => e.name?.trim())
            .map((e) => ({
              id: e.id,
              name: (e.name ?? '').trim(),
              type: e._type || 'Enumeration',
              active: e.active !== false,
              ...(e.color ? { color: e.color } : {}),
            }));
          settings.openprojectCustomFieldCatalog = customFields.map((f) => ({
            key: f.key,
            name: f.name,
            type: f.type,
            ...(f.sampleWpType ? { sampleWpType: f.sampleWpType } : {}),
            ...(f.options?.length ? { options: f.options } : {}),
          }));
          settings.openprojectGroupCatalog = groupCatalog;
          return settings;
        },
        req.authUser?.person.id ?? null,
      );

      const catalog = mergedCatalog;
      return {
        source: 'live' as const,
        projects: catalog.map((p) => ({
          id: String(p.id),
          name: p.name,
          identifier: p.identifier,
          active: p.active,
        })),
        statuses: statuses.map((s) => ({
          id: s.id,
          name: s.name ?? '',
          isClosed: s.isClosed ?? false,
        })),
        types: types.map((t) => ({
          id: t.id,
          name: t.name ?? '',
          isMilestone: t.isMilestone ?? false,
        })),
        groups: groupCatalog,
        enumerations: savedSettings.openprojectEnumerationCatalog,
        customFields: savedSettings.openprojectCustomFieldCatalog,
        rosterGroupIds: savedSettings.openprojectRosterGroupIds ?? [],
        teamStaging: this.config.openproject.teamStaging,
      };
    } catch (err) {
      return {
        source: 'error' as const,
        projects: [],
        statuses: [],
        types: [],
        groups: [],
        enumerations: [],
        customFields: [],
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** รายงานเทียบสด: users/groups · types/status · CF · enumerations */
  @Get('integrations/openproject/sync-audit')
  @Roles('admin', 'lead')
  async openProjectSyncAudit() {
    const client = await this.syncService.getClient();
    if (!client) {
      return { source: 'offline' as const, message: 'ยังไม่ได้ตั้งค่า OpenProject' };
    }
    const settings = await getSettings(this.db);
    const people = await listPeople(this.db, false);
    const rosterGroupIds = settings.openprojectRosterGroupIds ?? [];
    const mapping = settings.openprojectMapping;

    const opUsers: { id: number; name: string; locked: boolean }[] = [];
    try {
      for await (const user of client.paginateUsers()) {
        opUsers.push({
          id: user.id,
          name: user.name || user.login || `User ${user.id}`,
          locked: user.status === 'locked',
        });
      }
    } catch (err) {
      return {
        source: 'error' as const,
        message: err instanceof Error ? err.message : String(err),
      };
    }

    const groups = await client.listGroups().catch(() => []);
    const groupMembers: {
      id: number;
      name: string;
      memberIds: number[];
    }[] = [];
    const rosterMemberIds = new Set<number>();
    for (const g of groups) {
      const memberIds = await client.listGroupMemberUserIds(g.id).catch(() => [] as number[]);
      groupMembers.push({
        id: g.id,
        name: (g.name ?? `Group ${g.id}`).trim(),
        memberIds,
      });
      if (rosterGroupIds.includes(g.id)) {
        for (const id of memberIds) rosterMemberIds.add(id);
      }
    }

    const peopleByOp = new Map(
      people.filter((p) => p.openprojectUserId != null).map((p) => [p.openprojectUserId!, p]),
    );
    const activePeople = people.filter((p) => p.active);
    const activeNotInRoster =
      rosterGroupIds.length === 0
        ? []
        : activePeople
            .filter((p) => p.openprojectUserId == null || !rosterMemberIds.has(p.openprojectUserId))
            .map((p) => ({
              id: p.id,
              nickname: p.nickname,
              openprojectUserId: p.openprojectUserId ?? null,
            }));
    const inRosterMissingOrInactive =
      rosterGroupIds.length === 0
        ? []
        : [...rosterMemberIds]
            .map((opId) => {
              const person = peopleByOp.get(opId);
              const opUser = opUsers.find((u) => u.id === opId);
              if (person?.active) return null;
              return {
                opUserId: opId,
                opName: opUser?.name ?? null,
                personId: person?.id ?? null,
                personActive: person?.active ?? false,
                locked: opUser?.locked ?? false,
              };
            })
            .filter((row): row is NonNullable<typeof row> => row != null);

    const [registry, liveTypes, liveStatuses, liveEnums, liveCfs] = await Promise.all([
      getMasterRegistrySnapshot(this.db, { activeOnly: false }),
      client.listTypes().catch(() => []),
      client.listStatuses().catch(() => []),
      client.listEnumerations().catch(() => []),
      client.discoverCustomFieldsFromSchemas(40).catch(() => []),
    ]);

    // The registry decides the stage and the category; the pairs in the settings only stand in for names it lacks.
    const missingFrom = (known: readonly { name: string }[], live: readonly { id: number; name?: string }[]) => {
      const names = new Set(known.map((k) => k.name.trim().toLowerCase()));
      return live
        .filter((l) => l.name?.trim() && !names.has(l.name.trim().toLowerCase()))
        .map((l) => ({ id: l.id, name: l.name ?? '' }));
    };
    const unmappedStatuses = missingFrom(registry.statuses, liveStatuses);
    const unmappedTypes = missingFrom(registry.types, liveTypes);

    const mappedCfEntries = Object.entries(mapping.customFields ?? {}).filter(
      ([, v]) => typeof v === 'string' && v.trim(),
    ) as [string, string][];
    const schemaKeys = new Set(liveCfs.map((f) => f.key));
    const mappedMissingInSchema = mappedCfEntries
      .filter(([, key]) => !schemaKeys.has(key))
      .map(([semantic, key]) => ({ semantic, key }));
    const importantKeys = [
      'customField43',
      'customField44',
      'customField45',
      'customField46',
      'customField163',
      'customField185',
      'customField215',
      'customField217',
      'customField219',
      'customField220',
      'customField127',
      'customField198',
      'customField199',
      'customField48',
    ];
    const importantCfStatus = importantKeys.map((key) => ({
      key,
      foundInSchema: schemaKeys.has(key),
      schemaName: liveCfs.find((f) => f.key === key)?.name ?? null,
    }));

    return {
      source: 'live' as const,
      teamStaging: this.config.openproject.teamStaging,
      rosterGroupIds,
      users: {
        opTotal: opUsers.length,
        opLocked: opUsers.filter((u) => u.locked).length,
        peopleTotal: people.length,
        peopleActive: activePeople.length,
        peopleLinked: peopleByOp.size,
        activeNotInRoster,
        inRosterMissingOrInactive,
      },
      groups: groupMembers.map((g) => ({
        id: g.id,
        name: g.name,
        memberCount: g.memberIds.length,
        selected: rosterGroupIds.includes(g.id),
      })),
      types: {
        liveCount: liveTypes.length,
        catalogCount: settings.openprojectTypeCatalog?.length ?? 0,
        unmapped: unmappedTypes,
      },
      statuses: {
        liveCount: liveStatuses.length,
        catalogCount: settings.openprojectStatusCatalog?.length ?? 0,
        unmapped: unmappedStatuses,
      },
      customFields: {
        discoveredCount: liveCfs.length,
        mappedCount: mappedCfEntries.length,
        mappedMissingInSchema,
        importantCfStatus,
        fields: liveCfs,
      },
      enumerations: {
        liveCount: liveEnums.length,
        catalogCount: settings.openprojectEnumerationCatalog?.length ?? 0,
        items: liveEnums.map((e) => ({
          id: e.id,
          name: e.name ?? '',
          type: e._type || 'Enumeration',
          active: e.active !== false,
        })),
      },
    };
  }

  /** สมาชิกต่อโปรเจกต์จาก OpenProject (เฟส C) — อ่านอย่างเดียว */
  @Get('integrations/openproject/memberships')
  @Roles('admin', 'lead')
  async openProjectMemberships(@Query('project') projectRaw?: string) {
    const project = (projectRaw ?? '').trim();
    if (!project) {
      return { source: 'error' as const, items: [], message: 'ระบุ project=identifier หรือ id' };
    }
    const client = await this.syncService.getClient();
    if (!client) {
      return { source: 'offline' as const, items: [], message: 'ยังไม่ได้ตั้งค่า OpenProject' };
    }
    try {
      const items = await client.listMemberships({ project });
      return {
        source: 'live' as const,
        items: items.map((m) => ({
          id: m.id,
          principal: m._links?.principal?.title ?? null,
          principalHref: m._links?.principal?.href ?? null,
          roles: (m._links?.roles ?? []).map((r) => r.title ?? '').filter(Boolean),
          project: m._links?.project?.title ?? null,
        })),
      };
    } catch (err) {
      return {
        source: 'error' as const,
        items: [],
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // --- Phase 4: Sync Lifecycle, Blocklist & Soft-Delete / Hard Purge ---

  @Get('sync/sources')
  @Roles('admin', 'executive', 'manager', 'lead')
  async getSyncSources() {
    return getSyncSourcesEnabled(this.db);
  }

  @Put('sync/sources')
  @Roles('admin')
  async toggleSyncSource(
    @Body() body: { source: 'openproject' | 'gitlab'; enabled: boolean },
    @Req() req: AuthedRequest,
  ) {
    if (body.source !== 'openproject' && body.source !== 'gitlab') {
      throw new BadRequestException('แหล่งข้อมูลต้องเป็น openproject หรือ gitlab');
    }
    const updated = await setSyncSourceEnabled(this.db, body.source, Boolean(body.enabled));
    await this.db.audit(req.authUser?.person.id ?? null, 'sync.toggle_source', body.source, {
      enabled: Boolean(body.enabled),
    });
    return { ok: true, sources: updated };
  }

  @Get('sync/blocklist')
  @Roles('admin', 'executive', 'manager', 'lead')
  async getSyncBlocklist() {
    const [blocklist, archivedTickets, sources] = await Promise.all([
      listSyncBlocklist(this.db),
      listArchivedWorkItems(this.db),
      getSyncSourcesEnabled(this.db),
    ]);
    return { ok: true, blocklist, archivedTickets, sources };
  }

  @Post('sync/archive/ticket')
  @Roles('admin', 'manager', 'lead')
  async archiveTicketEndpoint(
    @Body() body: { ticketId: string; reason?: string },
    @Req() req: AuthedRequest,
  ) {
    if (!body.ticketId?.trim()) {
      throw new BadRequestException('ระบุ ticketId');
    }
    const res = await archiveTicket(
      this.db,
      body.ticketId.trim(),
      body.reason?.trim() || null,
      req.authUser?.person.id ?? null,
    );
    if (res.ok) {
      await this.db.audit(req.authUser?.person.id ?? null, 'sync.archive_ticket', body.ticketId, {
        reason: body.reason,
      });
    }
    return res;
  }

  @Post('sync/restore/ticket')
  @Roles('admin', 'manager', 'lead')
  async restoreTicketEndpoint(
    @Body() body: { ticketId: string },
    @Req() req: AuthedRequest,
  ) {
    if (!body.ticketId?.trim()) {
      throw new BadRequestException('ระบุ ticketId');
    }
    const res = await restoreTicket(
      this.db,
      body.ticketId.trim(),
      req.authUser?.person.id ?? null,
    );
    if (res.ok) {
      await this.db.audit(req.authUser?.person.id ?? null, 'sync.restore_ticket', body.ticketId, {});
    }
    return res;
  }

  @Post('sync/purge/ticket')
  @Roles('admin')
  async purgeTicketEndpoint(
    @Body() body: { ticketId: string; confirmation: string },
    @Req() req: AuthedRequest,
  ) {
    if (!body.ticketId?.trim()) {
      throw new BadRequestException('ระบุ ticketId');
    }
    const res = await purgeTicket(
      this.db,
      body.ticketId.trim(),
      body.confirmation?.trim() || '',
      req.authUser?.person.id ?? null,
    );
    if (res.ok) {
      await this.db.audit(req.authUser?.person.id ?? null, 'sync.purge_ticket', body.ticketId, {
        confirmation: body.confirmation,
      });
    }
    return res;
  }

  @Post('sync/archive/project')
  @Roles('admin')
  async archiveProjectEndpoint(
    @Body() body: { projectKey: string; reason?: string },
    @Req() req: AuthedRequest,
  ) {
    if (!body.projectKey?.trim()) {
      throw new BadRequestException('ระบุ projectKey');
    }
    const res = await archiveProjectBlocklist(
      this.db,
      body.projectKey.trim(),
      body.reason?.trim() || null,
      req.authUser?.person.id ?? null,
    );
    if (res.ok) {
      await this.db.audit(req.authUser?.person.id ?? null, 'sync.archive_project', body.projectKey, {
        reason: body.reason,
      });
    }
    return res;
  }

  @Post('sync/restore/project')
  @Roles('admin')
  async restoreProjectEndpoint(
    @Body() body: { projectKey: string },
    @Req() req: AuthedRequest,
  ) {
    if (!body.projectKey?.trim()) {
      throw new BadRequestException('ระบุ projectKey');
    }
    const res = await restoreProjectBlocklist(
      this.db,
      body.projectKey.trim(),
      req.authUser?.person.id ?? null,
    );
    if (res.ok) {
      await this.db.audit(req.authUser?.person.id ?? null, 'sync.restore_project', body.projectKey, {});
    }
    return res;
  }

  private resolveGitLab() {
    return resolveGitLabConnection(this.db, this.config);
  }
}
