import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { extractTicketIdFromText, GitLabMergeRequestRaw } from '../../../shared/domain/gitlab-mr';
import { listGitBranches } from '../data/git.repo';
import { LiveTicketFields, Size, Ticket, TicketDueShift, TicketStageLog } from '../../../shared/domain/models';
import { applyMasterStatusToTicketPatch, opStatusCandidatesForStage } from '../../../shared/domain/master-registry';
import { opinionStarsOrNull } from '../../../shared/domain/opinion-stars';
import { scoreOptionsFromRubrics } from '../../../shared/domain/score-ledger';
import { scoreTicket } from '../../../shared/domain/scoring';
import {
  addWorkingDays,
  applyGanttDateEdit,
  detectActiveWipTickets,
  personDaysOff,
} from '../../../shared/domain/work-views';
import {
  canMoveWorkflowByRole,
  statusFollowsMyProject,
  todayInBangkok,
  workflowStatusOf,
} from '../../../shared/domain/workflow';
import { withLateOpeningDecision } from '../../../shared/domain/late-opening';
import { isQaBounce } from '../../../shared/domain/notifications';
import { assignUndoRefusal } from '../../../shared/domain/assign-undo';
import { normalizeIsoDateOnly } from '../../../shared/domain/policy-sla';
import {
  assignedTo,
  unassigned,
  type HeldTicketsResponse,
  type TicketAssigneeResponse,
  type TicketAssigneeSaveResponse,
} from '../../../shared/domain/ticket-owner';
import { OP_EDITABLE_FIELDS } from '../../../shared/domain/op-fields';
import type {
  OpEditableFieldsResponse,
  OpFieldEdits,
  OpFieldsSaveResponse,
  OpTypeExtraValues,
  OpTypeRequirementsResponse,
} from '../../../shared/domain/op-fields';
import {
  defaultTimeActivity,
  statusChoices,
  type TicketStatusChangeResponse,
  type TicketStatusOptionsResponse,
  type TimeEntryOptionsResponse,
} from '../../../shared/domain/ticket-writes';
import { unownedTicketTracksForTeams } from '../../../shared/domain/ticket-counts';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { ScopeContext, VisibilityScopeService } from '../auth/visibility-scope.service';
import { joinQueryList, ListQuery, parseListQuery, resolveListedAssignees, toListPageResult } from '../common/list-query';
import { resolveAttachmentDeliveryPolicy, sanitizeEvidenceUrl } from '../common/security';
import { extractInlineAttachmentIds, opFormattableToText } from '../integrations/openproject/rich-text';
import { TtlCache } from '../common/ttl-cache';
import { APP_CONFIG, AppConfig } from '../config';
import { lockedPeriodCheck } from '../data/kpi-snapshots.repo';
import { getMasterRegistrySnapshot } from '../data/master-registry.repo';
import { closeOpenStageLog, insertDueShift, insertStageLog, listLeaves } from '../data/multi-team.repo';
import { getPerson } from '../data/people.repo';
import { listRubrics } from '../data/rubrics.repo';
import { connectionToken, getConnection, getSettings, inactiveProjectKeys } from '../data/settings.repo';
import {
  getWorkItem,
  getWorkItemByOpId,
  insertWorkItems,
  lastSuccessfulSync,
  listHeldWorkItems,
  listInterruptLinks,
  listOpenWorkItemsByAssignee,
  listWorkItems,
  nextLocalTicketId,
  queryWorkItemFilterValues,
  type WorkItemPageQuery,
  queryWorkItemsPage,
  searchWorkItemsLocal,
  upsertWorkItem,
} from '../data/work-items.repo';
import { Db } from '../db/db.service';
import { GitLabClient } from '../integrations/gitlab/gitlab.client';
import { resolveGitLabConnection } from '../integrations/gitlab/gitlab-resolver';
import { isoDurationToHours } from '../integrations/openproject/openproject.mapper';
import { OpenProjectSyncService } from '../integrations/openproject/openproject.sync';
import { NotificationsService } from '../notifications/notifications.service';
import { refreshTicketScore } from '../scoring/score-ledger.service';

/** Time myProject gets to answer when a ticket is opened; the browser itself gives up after 30 s. */
const OPEN_TICKET_BUDGET_MS = 12_000;
/** Rows of the «ถือไว้ตรวจ» list; its total always counts every ticket. */
const HELD_LIST_LIMIT = 200;

@Controller('api/work-items')
export class WorkItemsController {
  private readonly mrListCache = new TtlCache<GitLabMergeRequestRaw[]>(60_000, 100);

  constructor(
    private readonly db: Db,
    private readonly openProject: OpenProjectSyncService,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  @Get()
  async list(
    @Req() req: AuthedRequest,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('teamId') teamId?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('assigneeIds') assigneeIds?: string | string[],
    @Query('includeUnowned') includeUnowned?: string,
    @Query('statusScope') statusScope?: string,
    @Query('project') project?: string,
    @Query('opType') opType?: string,
    @Query('priority') priority?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('track') track?: string,
    @Query('filters') filters?: string,
  ) {
    const listQuery = parseListQuery(
      {
        q,
        page,
        pageSize,
        sort,
        dir,
        teamId,
        assigneeId,
        assigneeIds: joinQueryList(assigneeIds),
        includeUnowned,
        statusScope,
        project,
        opType,
        priority,
        fromDate,
        toDate,
        track,
        filters,
      },
      { defaultSort: 'id', defaultDir: 'asc' },
    );
    const { tickets, total, unclosedCount, closedCount } = await this.queryTickets(req, listQuery);
    const pageResult = listQuery.pagingRequested
      ? {
          items: tickets,
          total,
          page: listQuery.page,
          pageSize: listQuery.pageSize,
        }
      : toListPageResult(tickets, { ...listQuery, pagingRequested: true, page: 1, pageSize: tickets.length || 1, offset: 0 });

    return {
      ...pageResult,
      unclosedCount,
      closedCount,
      /** คงชื่อเดิมไว้ให้ผู้เรียกเก่าที่อ่าน `.tickets` */
      tickets: pageResult.items,
      result: pageResult.items,
      count: pageResult.total,
    };
  }

  /** ส่งออก CSV ด้วยฟิลเตอร์เดียวกับ list (ไม่จำกัดหน้า) */
  /**
   * Choices for a grid column filter menu: the distinct values of one field in the same slice
   * the list shows (same scope, search and other column filters).
   */
  @Get('filter-values')
  async filterValues(
    @Req() req: AuthedRequest,
    @Query('field') field?: string,
    @Query('q') q?: string,
    @Query('teamId') teamId?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('assigneeIds') assigneeIds?: string | string[],
    @Query('includeUnowned') includeUnowned?: string,
    @Query('statusScope') statusScope?: string,
    @Query('project') project?: string,
    @Query('opType') opType?: string,
    @Query('priority') priority?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('track') track?: string,
    @Query('filters') filters?: string,
  ) {
    const key = (field ?? '').trim();
    if (!key) throw new BadRequestException('field is required');
    const listQuery = parseListQuery(
      {
        q,
        teamId,
        assigneeId,
        assigneeIds: joinQueryList(assigneeIds),
        includeUnowned,
        statusScope,
        project,
        opType,
        priority,
        fromDate,
        toDate,
        track,
        filters,
      },
      { defaultSort: 'id', defaultDir: 'asc' },
    );
    const pageQuery = await this.pageQueryFor(req, listQuery, 1);
    return { field: key, values: await queryWorkItemFilterValues(this.db, pageQuery, key) };
  }

  @Get('export')
  @Roles('admin', 'lead', 'member')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @Req() req: AuthedRequest,
    @Res() res: Response,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('teamId') teamId?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('assigneeIds') assigneeIds?: string | string[],
    @Query('includeUnowned') includeUnowned?: string,
    @Query('statusScope') statusScope?: string,
    @Query('project') project?: string,
    @Query('opType') opType?: string,
    @Query('priority') priority?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('track') track?: string,
    @Query('filters') filters?: string,
    @Query('format') format?: string,
  ) {
    const listQuery = parseListQuery(
      {
        q,
        sort,
        dir,
        teamId,
        assigneeId,
        assigneeIds: joinQueryList(assigneeIds),
        includeUnowned,
        statusScope,
        project,
        opType,
        priority,
        fromDate,
        toDate,
        track,
        filters,
      },
      { defaultSort: 'id', defaultDir: 'asc' },
    );
    const exportQuery = {
      ...listQuery,
      pagingRequested: false,
      page: 1,
      pageSize: 50_000,
      offset: 0,
    };
    const { tickets } = await this.queryTickets(req, exportQuery, 50_000);
    const fmt = (format ?? 'csv').toLowerCase();
    const stamp = todayInBangkok().replace(/-/g, '');
    if (fmt === 'xlsx' || fmt === 'xls') {
      // ยังไม่มีไลบรารี XLSX — ส่ง CSV ที่เปิดใน Excel ได้ (BOM)
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="work-items-${stamp}.csv"`,
      );
    } else {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="work-items-${stamp}.csv"`,
      );
    }
    res.send(ticketsToCsv(tickets));
  }

  private async queryTickets(
    req: AuthedRequest,
    listQuery: ListQuery,
    maxLimit = 100,
  ): Promise<{
    tickets: Ticket[];
    total: number;
    unclosedCount: number;
    closedCount: number;
  }> {
    const page = await queryWorkItemsPage(this.db, await this.pageQueryFor(req, listQuery, maxLimit));
    return {
      tickets: page.items,
      total: page.total,
      unclosedCount: page.unclosedCount,
      closedCount: page.closedCount,
    };
  }

  /** The caller's slice as a repo query: access checks, team scope and staging included. */
  private async pageQueryFor(
    req: AuthedRequest,
    listQuery: ListQuery,
    maxLimit: number,
  ): Promise<WorkItemPageQuery> {
    const ctx = await this.scope.resolve(req.authUser);

    for (const id of listQuery.assigneeIds ?? []) {
      ctx.assertCanAccessPerson(id);
    }
    if (listQuery.assigneeId) {
      ctx.assertCanAccessPerson(listQuery.assigneeId);
    }
    const resolvedAssignees = resolveListedAssignees({
      assigneeId: listQuery.assigneeId,
      assigneeIds: listQuery.assigneeIds,
      teamAssignees: ctx.resolveTeamAssignees(listQuery.teamId),
    });

    // Work hub "ของทีม": a team's tickets also include the ones nobody owns yet in the team's track
    // (same rule as filterWorkTickets). Callers limited to their teams only ever load unassigned
    // tickets, so tickets assigned outside the roster are added for unrestricted callers only.
    const scopeTeams = listQuery.teamId ? [listQuery.teamId] : ctx.allowedTeams;
    const unowned =
      listQuery.includeUnowned && resolvedAssignees.fromTeamScope && scopeTeams?.length
        ? {
            tracks: unownedTicketTracksForTeams(scopeTeams),
            knownAssigneeIds:
              ctx.access === 'admin' || ctx.access === 'executive' ? ctx.allPeople.map((p) => p.id) : null,
          }
        : null;

    let expandedProject = listQuery.project;
    if (listQuery.project) {
      const settings = await getSettings(this.db);
      const catalog = settings.openprojectProjectCatalog ?? [];
      const keys = new Set<string>();
      for (const raw of listQuery.project.split(',').map((s) => s.trim()).filter(Boolean)) {
        keys.add(raw);
        const match = catalog.find(
          (c) =>
            c.identifier === raw ||
            (c.id > 0 && String(c.id) === raw) ||
            c.name === raw,
        );
        if (match) {
          if (match.identifier) keys.add(match.identifier);
          if (match.id > 0) keys.add(String(match.id));
          if (match.name) keys.add(match.name);
        }
      }
      expandedProject = [...keys].join(',');
    }

    return {
      q: listQuery.q || undefined,
      statusScope: listQuery.statusScope,
      assigneeId: resolvedAssignees.assigneeId,
      assigneeIds: resolvedAssignees.assigneeIds,
      unowned,
      // Same team-staging rule as the bootstrap ticket slice, so paged lists match the hub counts.
      rdStagingPeopleIds:
        this.config.openproject.teamStaging === 'rd' ? ctx.allPeople.map((p) => p.id) : null,
      project: expandedProject,
      opType: listQuery.opType,
      priority: listQuery.priority,
      fromDate: listQuery.fromDate,
      toDate: listQuery.toDate,
      track: listQuery.track,
      sort: listQuery.sort || 'id',
      dir: listQuery.dir,
      limit: listQuery.pagingRequested ? listQuery.pageSize : maxLimit,
      offset: listQuery.pagingRequested ? listQuery.offset : 0,
      maxLimit,
      filters: listQuery.filters,
    };
  }

  @Get('live-search')
  @Roles('admin', 'lead', 'member')
  async liveSearch(@Query('q') qRaw: string | undefined, @Req() req: AuthedRequest) {
    const q = (qRaw ?? '').trim();
    if (!q) {
      return { source: 'offline' as const, local: [], live: [], writeback: this.config.openproject.writeback };
    }
    const ctx = await this.scope.resolve(req.authUser);
    const foundLocal = (await searchWorkItemsLocal(this.db, q, 20)).filter((t) =>
      ctx.canAccessTicket(t),
    );
    const local = foundLocal.map((t) => ({
      id: t.id,
      title: t.title ?? t.id,
      status: workflowStatusOf(t),
      assigneeId: t.assigneeId,
      opId: t.opId ?? null,
      source: t.source,
    }));

    const client = ctx.access === 'member' ? null : await this.openProject.getClient();
    if (!client) {
      return { source: 'offline' as const, local, live: [], writeback: this.config.openproject.writeback };
    }
    try {
      const found = await client.searchWorkPackages(q, { pageSize: 20 });
      const live = found.map((wp) => ({
        id: `OP-${wp.id}`,
        opId: wp.id,
        title: wp.subject ?? `OP-${wp.id}`,
        status: wp._embedded?.status?.name ?? '',
        updatedAt: wp.updatedAt ?? null,
      }));
      return { source: 'live' as const, local, live, writeback: this.config.openproject.writeback };
    } catch (err) {
      return {
        source: 'offline' as const,
        local,
        live: [],
        writeback: this.config.openproject.writeback,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Tickets a person holds to review or test while somebody else does the work: the caller, or with
   * `personId` anyone whose page the caller may open. Whoever tests is often in another department than
   * the Programmer, so the rows say what the ticket is and never its score, and `canOpen` follows the
   * caller's own team rules as everywhere else.
   */
  @Get('held')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async held(@Req() req: AuthedRequest, @Query('personId') personIdRaw?: string): Promise<HeldTicketsResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const personId = String(personIdRaw ?? '').trim() || ctx.selfId;
    if (personId !== ctx.selfId) ctx.assertCanAccessPerson(personId, { selfOnlyForMember: true });
    const [settings, creds] = await Promise.all([getSettings(this.db), this.openProject.resolveCredentials()]);
    const { total, tickets } = await listHeldWorkItems(this.db, personId, {
      inactiveProjectKeys: inactiveProjectKeys(settings.openprojectProjectCatalog),
      limit: HELD_LIST_LIMIT,
    });
    const names = new Map(ctx.allPeople.map((p) => [p.id, p.nickname]));
    const opBase = (creds?.url ?? '').replace(/\/+$/, '');
    return {
      total,
      rows: tickets.map((t) => ({
        id: t.id,
        title: t.title?.trim() || t.module || t.id,
        status: t.opStatus?.trim() || workflowStatusOf(t),
        stage: workflowStatusOf(t),
        ownerId: t.assigneeId,
        ownerName: names.get(t.assigneeId) ?? 'ยังไม่ผูกบัญชี',
        dueOn: normalizeIsoDateOnly(t.dueOn),
        opUrl: opBase && t.opId != null ? `${opBase}/work_packages/${t.opId}` : null,
        canOpen: ctx.canAccessTicket(t),
      })),
    };
  }

  @Get(':id/detail')
  @Roles('admin', 'lead', 'member')
  async detail(@Param('id') id: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const stored = await getWorkItem(this.db, id);
    if (!stored) {
      return { ok: false, message: 'ไม่พบใบงาน', source: 'offline' as const };
    }
    ctx.assertCanAccessTicket(stored);
    let ticket = stored;
    let live: LiveTicketFields | null = null;
    // False when the values shown may be behind myProject: not read, not saved, or skipped by the sync.
    let ticketIsCurrent = false;
    const writeback = this.config.openproject.writeback;
    const [client, opCreds] = await Promise.all([
      this.openProject.getClient(AbortSignal.timeout(OPEN_TICKET_BUDGET_MS)),
      this.openProject.resolveCredentials(),
    ]);
    const opBase = (opCreds?.url ?? '').replace(/\/+$/, '');
    const opId = typeof ticket.opId === 'number' ? ticket.opId : null;

    let description = '';
    let descriptionImages: {
      id: number;
      fileName: string;
      previewUrl: string;
      downloadProxyUrl: string;
    }[] = [];
    let authorName: string | null = null;
    let createdAt: string | null = null;
    let updatedAt: string | null = null;
    let projectTitle: string | null = ticket.opProject ?? null;
    let relations: {
      id: number;
      type: string;
      fromTitle: string;
      toTitle: string;
      fromId: number | null;
      toId: number | null;
    }[] = [];
    let attachments: {
      id: number;
      fileName: string;
      fileSize: number;
      contentType: string;
      downloadUrl: string;
      previewUrl: string;
      downloadProxyUrl: string;
      previewKind: 'image' | 'pdf' | 'text' | 'video' | 'audio' | 'none';
    }[] = [];
    let watchers: { id: number; name: string }[] = [];
    let timeEntries: {
      id: number;
      spentOn: string;
      hours: number;
      userTitle: string;
      comment: string;
    }[] = [];
    let activities: {
      createdAt: string;
      text: string;
      userTitle?: string;
      inlineImages?: { id: number; fileName: string; previewUrl: string; downloadProxyUrl: string }[];
    }[] = [];
    let source: 'live' | 'offline' = 'offline';
    const errors: string[] = [];

    if (client && opId != null) {
      source = 'live';
      try {
        const absUrl = (href: string | null | undefined): string => {
          const raw = (href ?? '').trim();
          if (!raw) return '';
          if (/^https?:\/\//i.test(raw)) return raw;
          if (raw.startsWith('/') && opBase) return `${opBase}${raw}`;
          return raw;
        };
        const ticketEncoded = encodeURIComponent(ticket.id);
        const [wp, rels, atts, entries, acts, watcherRows] = await Promise.all([
          client.getWorkPackage(opId),
          client.getWorkPackageRelations(opId),
          client.getWorkPackageAttachments(opId),
          client.listWorkPackageTimeEntries(opId),
          client.getActivities(opId),
          client.listWorkPackageWatchers(opId).catch(() => []),
        ]);
        const opened = await this.openProject.syncOpenedTicket(client, wp, acts);
        live = opened.live;
        if (opened.ticket) {
          ticket = opened.ticket;
          ticketIsCurrent = true;
        }
        if (opened.error) errors.push(opened.error);
        const wpDesc = (wp as { description?: { raw?: string; html?: string } }).description;
        description = opFormattableToText(wpDesc);
        createdAt = wp.createdAt ?? null;
        updatedAt = wp.updatedAt ?? null;
        const authorLink = wp._links?.['author'];
        const author =
          authorLink && !Array.isArray(authorLink) ? authorLink : Array.isArray(authorLink) ? authorLink[0] : null;
        authorName = author?.title?.trim() || null;
        const projectLink = wp._links?.['project'];
        const project =
          projectLink && !Array.isArray(projectLink)
            ? projectLink
            : Array.isArray(projectLink)
              ? projectLink[0]
              : null;
        if (project?.title?.trim()) {
          projectTitle = project.title.trim();
        }
        relations = rels.map((r) => ({
          id: r.id,
          type: r.type ?? r.reverseType ?? 'relates',
          fromTitle: r._links?.from?.title ?? '',
          toTitle: r._links?.to?.title ?? '',
          fromId: idFromHrefSafe(r._links?.from?.href),
          toId: idFromHrefSafe(r._links?.to?.href),
        }));
        attachments = atts.map((a) => {
          const fileName = a.fileName ?? `file-${a.id}`;
          const contentType = a.contentType ?? '';
          const previewUrl = `/api/work-items/${ticketEncoded}/attachments/${a.id}/content`;
          return {
            id: a.id,
            fileName,
            fileSize: a.fileSize ?? 0,
            contentType,
            downloadUrl: absUrl(
              a._links?.downloadLocation?.href || a._links?.staticDownloadLocation?.href || '',
            ),
            previewUrl,
            downloadProxyUrl: `${previewUrl}?download=1`,
            previewKind: previewKindFor(contentType, fileName),
          };
        });
        const attById = new Map(attachments.map((a) => [a.id, a] as const));
        const toInlineRefs = (ids: number[]) =>
          ids.map((attId) => {
            const hit = attById.get(attId);
            const previewUrl = `/api/work-items/${ticketEncoded}/attachments/${attId}/content`;
            return {
              id: attId,
              fileName: hit?.fileName ?? `image-${attId}.png`,
              previewUrl: hit?.previewUrl ?? previewUrl,
              downloadProxyUrl: hit?.downloadProxyUrl ?? `${previewUrl}?download=1`,
            };
          });
        descriptionImages = toInlineRefs(extractInlineAttachmentIds(wpDesc));
        watchers = watcherRows.map((w) => ({ id: w.id, name: w.name }));
        timeEntries = entries.map((e) => ({
          id: e.id,
          spentOn: e.spentOn ?? '',
          hours: isoDurationToHours(e.hours),
          userTitle: e._links?.user?.title ?? '',
          comment: opFormattableToText(e.comment),
        }));
        activities = acts.map((a) => {
          const commentText = opFormattableToText(a.comment);
          const detailText = (a.details ?? []).map((d) => d.raw ?? '').filter(Boolean).join(' · ');
          const inlineImages = toInlineRefs(extractInlineAttachmentIds(a.comment));
          return {
            createdAt: a.createdAt ?? '',
            text: commentText || detailText || 'อัปเดต',
            userTitle: a._links?.user?.title ?? '',
            ...(inlineImages.length > 0 ? { inlineImages } : {}),
          };
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        source = 'offline';
        live = null;
        ticketIsCurrent = false;
      }
    }
    // The ticket may have moved to someone this person is not allowed to see.
    ctx.assertCanAccessTicket(ticket);

    if (timeEntries.length === 0 && ticket.actualMd > 0) {
      timeEntries = [
        {
          id: 0,
          spentOn: String(ticket.closedOn || ticket.dueOn || '').slice(0, 10),
          hours: Math.round(ticket.actualMd * ((await getSettings(this.db)).hoursPerMd || 6) * 100) / 100,
          userTitle: ticket.assigneeId,
          comment: 'จากข้อมูลในสกอร์การ์ด (โหมดออฟไลน์)',
        },
      ];
    }

    const [mrs, branches, rubrics, lastSync, links] = await Promise.all([
      this.resolveTicketMrs(ticket),
      listGitBranches(this.db, { ticketId: ticket.id, opId: ticket.opId }).catch(() => []),
      listRubrics(this.db),
      lastSuccessfulSync(this.db, 'openproject'),
      listInterruptLinks(this.db, ticket),
    ]);
    // A ticket this person may not open, or that was never synced, shows its number only.
    const linked = (id: string, other?: Ticket) => ({
      id,
      title: other && ctx.canAccessTicket(other) ? other.title?.trim() || other.id : null,
    });
    const interrupts = {
      by: (ticket.interruptedBy ?? []).map((id) => linked(id, links.by.find((t) => t.id === id))),
      of: links.of.map((t) => linked(t.id, t)),
    };
    const scores = scoreTicket(ticket, scoreOptionsFromRubrics(rubrics));

    const opUrl = opId != null && opBase ? `${opBase}/work_packages/${opId}` : null;

    return {
      ok: true,
      source,
      writeback,
      ticket,
      live,
      ticketIsCurrent,
      lastSyncedAt: lastSync?.finished_at ?? null,
      interrupts,
      scores: {
        week: scores.week,
        accuracy: scores.accuracy,
        review: scores.review,
        reopen: scores.reopen,
        total: scores.total,
      },
      description,
      descriptionImages,
      authorName,
      createdAt,
      updatedAt,
      projectTitle,
      relations,
      attachments,
      watchers,
      timeEntries,
      activities,
      mrs,
      branches,
      opUrl: opUrl || null,
      errors,
    };
  }

  @Get(':id/attachments/:attachmentId/content')
  @Roles('admin', 'lead', 'member')
  async attachmentContent(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Query('download') download: string | undefined,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const attId = Number(attachmentId);
    if (!Number.isInteger(attId) || attId <= 0) {
      throw new BadRequestException('รหัสไฟล์แนบไม่ถูกต้อง');
    }
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket);

    const opId = typeof ticket.opId === 'number' ? ticket.opId : null;
    const client = await this.openProject.getClient();
    if (!client || opId == null) {
      throw new NotFoundException('ใบงานนี้ยังไม่เชื่อมต่อ OpenProject');
    }

    let att;
    try {
      att = await client.getAttachment(attId);
    } catch {
      throw new NotFoundException('ไม่พบไฟล์แนบใน OpenProject');
    }

    const container = /\/work_packages\/(\d+)(?:\?|$)/.exec(att._links?.container?.href ?? '');
    const containerId = container ? Number(container[1]) : null;
    let allowed = containerId === opId;
    if (containerId == null) {
      const wpAtts = await client.getWorkPackageAttachments(opId).catch(() => []);
      allowed = wpAtts.some((item) => item.id === attId);
    } else if (!allowed) {
      // Text copied from another ticket keeps that ticket's images: show them to people who may open it.
      const owner = await getWorkItemByOpId(this.db, containerId);
      allowed = !!owner && ctx.canAccessTicket(owner);
    }
    if (!allowed) {
      throw new ForbiddenException('ไฟล์นี้อยู่ในใบงานอื่นที่คุณไม่มีสิทธิ์เปิด');
    }

    const fetched = await client.fetchAttachmentContent(
      attId,
      att._links?.downloadLocation?.href || att._links?.staticDownloadLocation?.href,
    );
    if (!fetched.ok || !fetched.bytes) {
      if (fetched.tooLarge || fetched.status === 413) {
        res.status(413).json({ ok: false, message: 'ไฟล์มีขนาดใหญ่เกิน 25 MB สำหรับพรีวิว' });
        return;
      }
      res.status(fetched.status || 502).json({ ok: false, message: 'ไม่สามารถดึงไฟล์แนบจาก myProject ได้' });
      return;
    }

    const fileName = (att.fileName ?? `attachment-${attId}`).replace(/[\r\n"]/g, '_');
    const policy = resolveAttachmentDeliveryPolicy(att.contentType || fetched.contentType, download);
    const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_') || `attachment-${attId}`;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', policy.xFrameOptions);
    if (policy.contentSecurityPolicy) {
      res.setHeader('Content-Security-Policy', policy.contentSecurityPolicy);
    }
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', policy.contentType);
    res.setHeader(
      'Content-Disposition',
      `${policy.forceDownload ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    res.send(fetched.bytes);
  }

  /** The person a change on myProject is made for, as myProject knows them. */
  private async myProjectActor(ctx: ScopeContext): Promise<{ opUserId: number | null; name: string; track: string | null }> {
    const person = ctx.selfId ? await getPerson(this.db, ctx.selfId) : null;
    return {
      opUserId: person?.openprojectUserId ?? null,
      name: person?.fullName || person?.nickname || ctx.selfId || 'ผู้ใช้ myTask',
      track: person?.track ?? null,
    };
  }

  private async masterStatuses() {
    return (await getMasterRegistrySnapshot(this.db, { activeOnly: false })).statuses;
  }

  /** Kinds of work to log hours under, and the one that fits the person. */
  @Get(':id/time-entry-options')
  @Roles('admin', 'lead', 'member')
  async timeEntryOptions(@Param('id') id: string, @Req() req: AuthedRequest): Promise<TimeEntryOptionsResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket, { allowUnassignedForMember: false });
    const actor = await this.myProjectActor(ctx);
    const base = {
      writeback: this.config.openproject.writeback,
      loggedAs: actor.opUserId ? actor.name : null,
      activities: [],
      defaultActivityId: null,
    };
    if (typeof ticket.opId !== 'number') {
      return { ...base, ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject' };
    }
    try {
      const activities = await this.openProject.getTimeActivities(ticket.opId);
      return { ...base, ok: true, activities, defaultActivityId: defaultTimeActivity(actor.track, activities) };
    } catch (error) {
      return { ...base, ok: false, message: `โหลดประเภทงานจาก myProject ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  /** Statuses this person may move the ticket to on myProject. */
  @Get(':id/op-status')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async opStatusOptions(@Param('id') id: string, @Req() req: AuthedRequest): Promise<TicketStatusOptionsResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket);
    const base = { writeback: this.config.openproject.writeback, current: ticket.opStatus ?? null, choices: [] };
    if (typeof ticket.opId !== 'number') {
      return { ...base, ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject' };
    }
    if (!this.canEditOpFields(ctx, ticket)) {
      return { ...base, ok: true };
    }
    try {
      const [allowed, master] = await Promise.all([
        this.openProject.getAllowedStatuses(ticket.opId),
        this.masterStatuses(),
      ]);
      return { ...base, ok: true, choices: statusChoices(ctx.access, ticket.opStatus, allowed, master) };
    } catch (error) {
      return { ...base, ok: false, message: `โหลดสถานะจาก myProject ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  @Post(':id/op-status')
  @Roles('admin', 'manager', 'lead', 'member')
  async changeOpStatus(
    @Param('id') id: string,
    @Body() body: { statusId?: number },
    @Req() req: AuthedRequest,
  ): Promise<TicketStatusChangeResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket, { allowUnassignedForMember: false });
    if (!this.canEditOpFields(ctx, ticket)) {
      throw new ForbiddenException('เปลี่ยนสถานะได้เฉพาะใบงานที่คุณรับผิดชอบ');
    }
    if (typeof ticket.opId !== 'number') {
      return { ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject' };
    }
    if (!this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const statusId = Number(body?.statusId);
    if (!Number.isInteger(statusId) || statusId <= 0) {
      throw new BadRequestException('statusId ต้องเป็นตัวเลข');
    }
    let allowed;
    try {
      allowed = await this.openProject.getAllowedStatuses(ticket.opId);
    } catch (error) {
      return { ok: false, message: `อ่านสถานะจาก myProject ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (!allowed.some((s) => s.id === statusId)) {
      return { ok: false, message: `myProject ไม่อนุญาตให้เปลี่ยนจาก "${ticket.opStatus ?? 'สถานะปัจจุบัน'}" ไปสถานะนี้` };
    }
    if (!statusChoices(ctx.access, ticket.opStatus, allowed, await this.masterStatuses()).some((s) => s.id === statusId)) {
      throw new ForbiddenException('สถานะนี้ให้หัวหน้าทีม ผู้จัดการ หรือผู้ดูแลระบบเป็นผู้เปลี่ยน');
    }
    const result = await this.openProject.writebackStatus(ticket.opId, statusId);
    await this.db.audit(ctx.selfId, result.ok ? 'work_item.op_status' : 'work_item.op_status_failed', id, {
      opId: ticket.opId,
      from: ticket.opStatus ?? null,
      statusId,
      ...(result.ok ? { to: result.status.name } : { error: result.message }),
    });
    if (result.ok) {
      await this.openProject.noteActor(ticket.opId, await this.myProjectActor(ctx), `เปลี่ยนสถานะเป็น ${result.status.name}`);
    }
    return result;
  }

  @Post(':id/time-entries')
  @Roles('admin', 'lead', 'member')
  async createTimeEntry(
    @Param('id') id: string,
    @Body() body: { hours?: number; spentOn?: string; comment?: string; activityId?: number },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(ticket, { allowUnassignedForMember: false });
    if (!this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const opId = ticket.opId;
    if (typeof opId !== 'number') {
      return { ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject' };
    }
    if (!this.canEditOpFields(ctx, ticket)) {
      throw new ForbiddenException('ลงเวลาได้เฉพาะใบงานที่คุณรับผิดชอบ');
    }
    const hours = typeof body.hours === 'number' && Number.isFinite(body.hours) ? body.hours : 0;
    if (hours <= 0 || hours > 24) {
      return { ok: false, message: 'hours ต้องอยู่ระหว่าง 0.01 ถึง 24 ชั่วโมง' };
    }
    const spentOn = (body.spentOn ?? todayInBangkok()).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) {
      return { ok: false, message: 'spentOn ต้องเป็นรูปแบบ YYYY-MM-DD' };
    }
    const actor = await this.myProjectActor(ctx);
    if (!actor.opUserId) {
      return { ok: false, message: 'บัญชีของคุณยังไม่ได้ผูกกับ myProject จึงลงเวลาในชื่อคุณไม่ได้ แจ้งผู้ดูแลระบบให้ผูกบัญชี' };
    }
    const activityId = Number.isInteger(body.activityId) && Number(body.activityId) > 0 ? body.activityId : undefined;
    const isoHours = hoursToIsoDuration(hours);
    const err = await this.openProject.writebackTimeEntry({
      workPackageId: opId,
      hours: isoHours,
      spentOn,
      comment: body.comment?.trim().slice(0, 2000) || undefined,
      opUserId: actor.opUserId,
      activityId,
    });
    if (err === 'writebackDisabled') {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่' };
    }
    if (err) {
      return { ok: false, message: err };
    }
    await this.db.audit(ctx.selfId, 'work_item.time_entry', id, { hours, spentOn, ...(activityId ? { activityId } : {}) });
    return { ok: true };
  }

  private isOnTicket(ctx: ScopeContext, ticket: Ticket): boolean {
    return [ticket.assigneeId, ticket.programmerId, ticket.currentAssigneeId, ticket.qaAssigneeId].includes(ctx.selfId);
  }

  /** Who may edit myProject custom fields: admin/manager/lead in scope, members only on tickets they work on. */
  private canEditOpFields(ctx: ScopeContext, ticket: Ticket): boolean {
    if (ctx.access === 'admin' || ctx.access === 'manager' || ctx.access === 'lead') {
      return true;
    }
    if (ctx.access !== 'member') {
      return false;
    }
    return this.isOnTicket(ctx, ticket);
  }

  /**
   * Who holds the ticket and who may get it. As on myProject, anyone in the project may hand it on; the
   * people on the ticket may do so even when it belongs to a team they may not open in myTask.
   */
  private async readAssignee(ctx: ScopeContext, ticket: Ticket): Promise<TicketAssigneeResponse> {
    const base = {
      writeback: this.config.openproject.writeback,
      title: ticket.title?.trim() || ticket.module || ticket.id,
      status: ticket.opStatus?.trim() || workflowStatusOf(ticket),
      scoreFollows: !ticket.programmerId,
    };
    const refuse = (message: string) => ({ ...base, ok: false, message, currentId: null, people: [] });
    if (typeof ticket.opId !== 'number') {
      return refuse('ใบงานนี้ยังไม่ได้ผูกกับ myProject');
    }
    let field;
    try {
      field = (await this.openProject.getEditableOpFields(ticket.opId)).find((f) => f.key === 'assignee');
    } catch (error) {
      return refuse(`โหลดรายชื่อจาก myProject ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!field?.writable) {
      return refuse('myProject ไม่ให้เปลี่ยน Assignee ของใบนี้');
    }
    const people = (field.options ?? []).map((o) => ({ id: o.id, name: o.label }));
    if (ctx.access === 'member' && !this.isOnTicket(ctx, ticket)) {
      const { opUserId } = await this.myProjectActor(ctx);
      if (!people.some((p) => p.id === opUserId)) {
        return refuse('คุณไม่ได้เป็นสมาชิกโปรเจกต์นี้ใน myProject จึงเปลี่ยน Assignee ไม่ได้');
      }
    }
    return { ...base, ok: true, currentId: typeof field.value === 'number' ? field.value : null, people };
  }

  private async ticketToHandOn(id: string, req: AuthedRequest): Promise<{ ctx: ScopeContext; ticket: Ticket }> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    if (!this.isOnTicket(ctx, ticket)) ctx.assertCanAccessTicket(ticket);
    return { ctx, ticket };
  }

  @Get(':id/assignee')
  @Roles('admin', 'manager', 'lead', 'member')
  async getAssignee(@Param('id') id: string, @Req() req: AuthedRequest): Promise<TicketAssigneeResponse> {
    const { ctx, ticket } = await this.ticketToHandOn(id, req);
    return this.readAssignee(ctx, ticket);
  }

  @Post(':id/assignee')
  @Roles('admin', 'manager', 'lead', 'member')
  async changeAssignee(
    @Param('id') id: string,
    @Body() body: { opUserId?: number },
    @Req() req: AuthedRequest,
  ): Promise<TicketAssigneeSaveResponse> {
    const { ctx, ticket } = await this.ticketToHandOn(id, req);
    const opUserId = body?.opUserId;
    if (typeof opUserId !== 'number' || !Number.isInteger(opUserId) || opUserId <= 0) {
      throw new BadRequestException('opUserId ต้องเป็นตัวเลข');
    }
    if (!this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const now = await this.readAssignee(ctx, ticket);
    if (!now.ok) {
      return { ok: false, message: now.message };
    }
    const to = now.people.find((p) => p.id === opUserId);
    if (!to) {
      return { ok: false, message: 'คนที่เลือกไม่ได้เป็นสมาชิกโปรเจกต์นี้ใน myProject' };
    }
    if (now.currentId === opUserId) {
      return { ok: false, message: `${to.name} ถือใบนี้อยู่แล้ว` };
    }
    const result = await this.openProject.writebackCustomFields(ticket.opId!, { assignee: opUserId });
    if (!result.ok) {
      return { ok: false, message: result.errors?.length ? result.errors.join(' · ') : result.message };
    }
    await this.db.audit(ctx.selfId, 'work_item.assignee', id, { from: now.currentId, to: opUserId });
    await this.openProject.noteActor(ticket.opId!, await this.myProjectActor(ctx), `เปลี่ยน Assignee เป็น ${to.name}`);
    return { ok: true, assigneeName: to.name };
  }

  /** Estimate and type change size / scoring category, so only admin, manager and lead may edit them. */
  private canEditRestrictedOpFields(ctx: { access: string }): boolean {
    return ctx.access === 'admin' || ctx.access === 'manager' || ctx.access === 'lead';
  }

  @Get(':id/op-fields')
  @Roles('admin', 'executive', 'manager', 'lead', 'member')
  async getOpFields(@Param('id') id: string, @Req() req: AuthedRequest): Promise<OpEditableFieldsResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket);
    const writeback = this.config.openproject.writeback;
    const canEdit = this.canEditOpFields(ctx, ticket);
    const allowRestricted = this.canEditRestrictedOpFields(ctx);
    if (typeof ticket.opId !== 'number') {
      return { ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject', writeback, canEdit: false, fields: [], slaContext: null };
    }
    try {
      const [fields, settings] = await Promise.all([
        this.openProject.getEditableOpFields(ticket.opId),
        getSettings(this.db),
      ]);
      return {
        ok: true,
        writeback,
        canEdit,
        // Estimate and type feed the score: members see them read-only.
        fields: allowRestricted ? fields : fields.map((f) => (f.restricted ? { ...f, writable: false } : f)),
        slaContext: {
          ticketType: ticket.type,
          priority: ticket.priority ?? null,
          opType: ticket.opType ?? null,
          workflowStatus: ticket.workflowStatus,
          closed: ticket.closed,
          closedOn: ticket.closedOn,
          startDate: ticket.actualStartOn ?? null,
          readyForQaAt: ticket.readyForQaAt ?? null,
          devDeliveredOn: ticket.devDeliveredOn ?? null,
          autoSla: settings.openprojectMapping.autoSla,
        },
      };
    } catch (error) {
      return {
        ok: false,
        message: `โหลดฟิลด์จาก myProject ไม่สำเร็จ: ${error instanceof Error ? error.message : String(error)}`,
        writeback,
        canEdit: false,
        fields: [],
        slaContext: null,
      };
    }
  }

  /** Required fields of another type that this ticket leaves empty (shown when a lead picks a new type). */
  @Get(':id/op-fields/type-requirements')
  @Roles('admin', 'manager', 'lead')
  async getOpTypeRequirements(
    @Param('id') id: string,
    @Query('typeId') typeIdRaw: string | undefined,
    @Req() req: AuthedRequest,
  ): Promise<OpTypeRequirementsResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket);
    if (!this.canEditRestrictedOpFields(ctx)) {
      throw new ForbiddenException('เปลี่ยนประเภทใบงานได้เฉพาะหัวหน้าทีมหรือผู้ดูแลระบบ');
    }
    const typeId = Number(typeIdRaw);
    if (!Number.isInteger(typeId) || typeId <= 0) {
      throw new BadRequestException('typeId ต้องเป็นตัวเลข');
    }
    if (typeof ticket.opId !== 'number') {
      return { ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject', fields: [] };
    }
    return this.openProject.getTypeChangeRequirements(ticket.opId, typeId);
  }

  @Patch(':id/op-fields')
  @Roles('admin', 'manager', 'lead', 'member')
  async saveOpFields(
    @Param('id') id: string,
    @Body() body: { edits?: OpFieldEdits; dryRun?: boolean; extraFields?: OpTypeExtraValues },
    @Req() req: AuthedRequest,
  ): Promise<OpFieldsSaveResponse> {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      throw new NotFoundException('ไม่พบใบงาน');
    }
    ctx.assertCanAccessTicket(ticket);
    if (!this.canEditOpFields(ctx, ticket)) {
      throw new ForbiddenException('แก้ฟิลด์ได้เฉพาะใบงานที่คุณรับผิดชอบ');
    }
    if (typeof ticket.opId !== 'number') {
      return { ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject' };
    }
    const edits = body?.edits;
    if (!edits || typeof edits !== 'object' || Array.isArray(edits)) {
      throw new BadRequestException('edits ต้องเป็น object');
    }
    const extraFields = body.extraFields;
    if (extraFields !== undefined && (!extraFields || typeof extraFields !== 'object' || Array.isArray(extraFields))) {
      throw new BadRequestException('extraFields ต้องเป็น object');
    }
    const dryRun = body.dryRun === true;
    const result = await this.openProject.writebackCustomFields(ticket.opId, edits, {
      dryRun,
      allowRestricted: this.canEditRestrictedOpFields(ctx),
      extraFields,
    });
    if (result.ok && !dryRun) {
      await this.db.audit(ctx.selfId, 'work_item.op_fields', id, {
        fields: result.changed ?? [],
        ...(result.extraChanged?.length ? { requiredFields: result.extraChanged } : {}),
      });
      const labels = (result.changed ?? []).map((key) => OP_EDITABLE_FIELDS.find((f) => f.key === key)?.label ?? key);
      await this.openProject.noteActor(ticket.opId, await this.myProjectActor(ctx), `แก้ ${labels.join(', ')}`);
    }
    return result;
  }

  @Post(':id/comments')
  @Roles('admin', 'lead', 'member')
  async postComment(
    @Param('id') id: string,
    @Body() body: { comment?: string },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(ticket);
    if (!this.config.openproject.writeback) {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่ (OPENPROJECT_WRITEBACK=false)' };
    }
    const opId = ticket.opId;
    if (typeof opId !== 'number') {
      return { ok: false, message: 'ใบงานนี้ยังไม่ได้ผูกกับ myProject' };
    }
    const comment = (body.comment ?? '').trim();
    if (!comment) {
      return { ok: false, message: 'comment required' };
    }
    if (comment.length > 10_000) {
      return { ok: false, message: 'comment ต้องไม่เกิน 10,000 ตัวอักษร' };
    }
    const err = await this.openProject.writebackComment(opId, comment, await this.myProjectActor(ctx));
    if (err === 'writebackDisabled') {
      return { ok: false, writebackDisabled: true, message: 'Writeback ยังปิดอยู่' };
    }
    if (err) {
      return { ok: false, message: err };
    }
    await this.db.audit(req.authUser?.person.id ?? null, 'work_item.comment', id, { length: comment.length });
    return { ok: true };
  }

  @Get(':id')
  async one(@Param('id') id: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (ticket) {
      ctx.assertCanAccessTicket(ticket);
    }
    return ticket ? { ticket } : { ticket: null };
  }

  private async resolveTicketMrs(ticket: Ticket) {
    const empty: {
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
    }[] = [];

    if (ticket.mrLink) {
      empty.push({
        iid: 0,
        projectId: '',
        title: ticket.mrLink,
        webUrl: ticket.mrLink,
        state: 'linked',
        ciStatus: 'unknown',
        commitSpan: { firstCommitOn: null, lastCommitOn: null, commitCount: 0 },
        unresolvedThreads: 0,
        reviewRounds: ticket.reviewRounds ?? 1,
        reviewers: ticket.reviewers ?? [],
      });
    }

    const gitlab = await this.resolveGitLabClient();
    if (!gitlab || gitlab.projectIds.length === 0) {
      return empty;
    }
    const { client, projectIds } = gitlab;
    const results: typeof empty = [];
    for (const projectId of projectIds) {
      try {
        const [opened, merged] = await Promise.all([
          this.mrListCache.getOrSet(`${projectId}:opened`, () =>
            client.listMergeRequests(projectId, { state: 'opened' }),
          ),
          this.mrListCache.getOrSet(`${projectId}:merged`, () =>
            client.listMergeRequests(projectId, { state: 'merged' }),
          ),
        ]);
        for (const mr of [...opened, ...merged]) {
          if (!mr.iid) continue;
          const ticketId =
            extractTicketIdFromText(mr.title) ||
            extractTicketIdFromText(mr.source_branch) ||
            extractTicketIdFromText(mr.description);
          const matches =
            ticketId.toUpperCase() === ticket.id.toUpperCase() ||
            (ticket.opId != null && ticketId === `OP-${ticket.opId}`) ||
            (ticket.mrLink && mr.web_url && ticket.mrLink === mr.web_url);
          if (!matches) continue;
          let commitSpan = { firstCommitOn: null as string | null, lastCommitOn: null as string | null, commitCount: 0 };
          let unresolvedThreads = 0;
          let reviewRounds = ticket.reviewRounds ?? 1;
          let ciStatus = 'unknown';
          try {
            const [commits, discussions, pipelines] = await Promise.all([
              client.getMrCommits(projectId, mr.iid),
              client.getMrDiscussions(projectId, mr.iid),
              client.getMrPipelines(projectId, mr.iid),
            ]);
            commitSpan = GitLabClient.commitSpan(commits);
            const summary = GitLabClient.discussionSummary(discussions);
            unresolvedThreads = summary.unresolvedThreads;
            reviewRounds = summary.reviewRounds;
            ciStatus = GitLabClient.latestCiStatus(pipelines);
          } catch {
            // keep defaults
          }
          results.push({
            iid: mr.iid,
            projectId: String(projectId),
            title: (mr.title ?? '').trim() || `!${mr.iid}`,
            webUrl: (mr.web_url ?? '').trim(),
            state: mr.merged_at ? 'merged' : 'opened',
            ciStatus,
            commitSpan,
            unresolvedThreads,
            reviewRounds,
            reviewers: (mr.reviewers ?? [])
              .map((r) => r.username?.trim().toLowerCase())
              .filter((u): u is string => Boolean(u)),
          });
        }
      } catch {
        // skip project
      }
    }
    return results.length > 0 ? results : empty;
  }

  private async resolveGitLabClient(): Promise<{
    client: GitLabClient;
    projectIds: string[];
  } | null> {
    const resolved = await resolveGitLabConnection(this.db, this.config);
    return resolved ? { client: resolved.client, projectIds: resolved.projectIds } : null;
  }

  @Post()
  @Roles('admin', 'lead', 'member')
  async create(@Body() body: { ticket?: Omit<Ticket, 'id'> & { id?: string } }, @Req() req: AuthedRequest) {
    const input = body.ticket;
    if (!input) {
      return { ok: false, message: 'ticket required' };
    }
    const ctx = await this.scope.resolve(req.authUser);
    const requestedId = typeof input.id === 'string' ? input.id.trim() : '';
    const id = requestedId || (await nextLocalTicketId(this.db));
    const existing = await getWorkItem(this.db, id);
    if (existing) {
      throw new ConflictException(`ใบงานรหัส ${id} มีอยู่ในระบบแล้ว`);
    }

    let ticket: Ticket;
    if (ctx.access === 'member') {
      if (input.assigneeId && input.assigneeId !== ctx.selfId) {
        throw new ForbiddenException('สมาชิกสร้างใบงานได้เฉพาะสำหรับตนเอง');
      }
      if (input.closed === true || input.workflowStatus === 'Done') {
        throw new ForbiddenException('สมาชิกไม่สามารถสร้างใบงานในสถานะปิดแล้ว (Done) ได้');
      }
      const cleanMrLink = input.mrLink ? sanitizeEvidenceUrl(input.mrLink) ?? '' : '';
      ticket = {
        ...input,
        id,
        assigneeId: ctx.selfId,
        closed: false,
        closedOn: null,
        workflowStatus:
          input.workflowStatus === 'Ready for QA' || input.workflowStatus === 'In QA'
            ? input.workflowStatus
            : 'In Progress',
        isMdDirect: false,
        mrLink: cleanMrLink,
        source: 'local',
      };
    } else {
      if (input.assigneeId?.trim()) {
        ctx.assertCanAccessPerson(input.assigneeId);
      }
      ticket = {
        ...input,
        id,
        source: ctx.isAdmin ? (input.source ?? 'local') : 'local',
      };
    }

    if (ticket.opType || ticket.opStatus) {
      const master = await getMasterRegistrySnapshot(this.db, { activeOnly: false });
      if (ticket.opType) {
        const matchedType = master.types.find(
          (t) => t.name.trim().toLowerCase() === ticket.opType!.trim().toLowerCase(),
        );
        if (matchedType) {
          ticket = {
            ...ticket,
            type: matchedType.scoringCategory,
            ...(matchedType.opTypeId != null ? { opTypeId: matchedType.opTypeId } : {}),
          };
        }
      }
      if (ticket.opStatus) {
        const statusPatch = applyMasterStatusToTicketPatch(master.statuses, ticket.opStatus);
        if (statusPatch) {
          const check = canMoveWorkflowByRole(ctx.access, statusPatch.workflowStatus, statusPatch.workflowStatus);
          if (!check.ok) {
            throw new ForbiddenException(check.message);
          }
          if (ctx.access === 'member' && statusPatch.isClosed) {
            throw new ForbiddenException('สมาชิกไม่สามารถสร้างใบงานในสถานะปิดแล้ว (Done) ได้');
          }
          ticket = {
            ...ticket,
            opStatus: statusPatch.opStatus,
            workflowStatus: statusPatch.workflowStatus,
            closed: statusPatch.isClosed,
            closedOn: statusPatch.isClosed ? (ticket.closedOn ?? todayInBangkok()) : null,
          };
        }
      }
    }

    const saved = await upsertWorkItem(this.db, ticket);
    await this.db.audit(ctx.selfId, 'work_item.create', id, { id });
    return { ok: true, ticket: saved };
  }

  @Post('import')
  @Roles('admin', 'lead')
  async importMany(@Body() body: { tickets?: Ticket[] }, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const incoming = Array.isArray(body.tickets) ? body.tickets : [];
    if (incoming.length > 2000) {
      throw new BadRequestException('นำเข้าได้สูงสุด 2,000 รายการต่อครั้ง');
    }
    if (!ctx.isAdmin) {
      for (const item of incoming) {
        if (item.assigneeId?.trim()) {
          ctx.assertCanAccessPerson(item.assigneeId);
        }
      }
    }
    const added = await insertWorkItems(this.db, incoming);
    const skipped = incoming.filter((ticket) => !added.includes(ticket.id)).map((ticket) => ticket.id);
    await this.db.audit(ctx.selfId, 'work_item.import', null, {
      added: added.length,
      skipped: skipped.length,
    });
    return { ok: true, added, skipped };
  }

  /**
   * Lead/Admin กำหนดขนาดใบงาน (เช่น กดยืนยันขนาดที่ระบบเสนอ) — ติด sizeSource = 'lead'
   * ซิงก์ myProject จะไม่ทับ เว้นแต่ใบงานบน myProject มีฟิลด์ขนาด
   */
  @Patch(':id/size')
  @Roles('admin', 'lead')
  async setSize(
    @Param('id') id: string,
    @Body() body: { size?: string },
    @Req() req: AuthedRequest,
  ) {
    const size = String(body.size ?? '').trim().toUpperCase();
    if (!(['XS', 'S', 'M', 'L', 'XL'] as const).includes(size as Size)) {
      throw new BadRequestException('size must be one of XS, S, M, L, XL');
    }
    const ctx = await this.scope.resolve(req.authUser);
    const existing = await getWorkItem(this.db, id);
    if (!existing) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(existing);
    if (existing.sizeSource === 'cf') {
      return { ok: false, message: 'ขนาดของใบงานนี้มาจากฟิลด์บน myProject — แก้ที่ myProject แทน' };
    }
    const saved = await upsertWorkItem(this.db, {
      ...existing,
      size: size as Size,
      sizeSource: 'lead',
    });
    await this.db.audit(ctx.selfId, 'work_item.size_confirm', id, {
      from: existing.size,
      fromSource: existing.sizeSource ?? null,
      to: size,
      suggested: existing.suggestedSize ?? null,
    });
    return { ok: true, ticket: saved };
  }

  /**
   * Lead/Admin ยืนยัน Estimate MD (เช่น ค่าที่ระบบเสนอจากขนาด) ให้ใบงานเปิดที่ยังไม่มีชั่วโมงประมาณ
   * ติด estimateSource = 'lead' — ซิงก์ไม่ทับจนกว่า myProject จะมีชั่วโมงประมาณของตัวเอง
   * ใบที่ปิดแล้วไม่ให้แก้ เพื่อไม่ให้คะแนนย้อนหลังเปลี่ยน
   */
  @Patch(':id/estimate')
  @Roles('admin', 'lead')
  async setEstimate(
    @Param('id') id: string,
    @Body() body: { estimateMd?: number },
    @Req() req: AuthedRequest,
  ) {
    const md = Math.round(Number(body.estimateMd) * 100) / 100;
    if (!Number.isFinite(md) || md <= 0 || md > 100) {
      throw new BadRequestException('estimateMd must be between 0 and 100 MD');
    }
    const ctx = await this.scope.resolve(req.authUser);
    const existing = await getWorkItem(this.db, id);
    if (!existing) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(existing);
    if (existing.closed) {
      return { ok: false, message: 'ใบงานปิดแล้ว — แก้ Estimate ย้อนหลังไม่ได้เพราะจะเปลี่ยนคะแนนที่คิดไปแล้ว' };
    }
    if (existing.estimateSource === 'op' && existing.estimateMd > 0) {
      return { ok: false, message: 'ใบงานนี้มีชั่วโมงประมาณบน myProject แล้ว — แก้ที่ myProject แทน' };
    }
    const saved = await upsertWorkItem(this.db, {
      ...existing,
      estimateMd: md,
      estimateSource: 'lead',
    });
    await this.db.audit(ctx.selfId, 'work_item.estimate_confirm', id, {
      from: existing.estimateMd,
      fromSource: existing.estimateSource ?? null,
      to: md,
      size: existing.size,
      suggestedSize: existing.suggestedSize ?? null,
    });
    return { ok: true, ticket: saved };
  }

  /**
   * ใบ R&D ที่เปิดหลังทำงานเสร็จ: หัวหน้ายืนยันว่าจะใช้วันส่งจริงที่กรอกไว้วัดตรงเวลาหรือไม่
   * ใบของตัวเองต้องให้คนอื่นยืนยัน และงวดที่ล็อกคะแนนแล้วไม่เปลี่ยน
   */
  @Patch(':id/late-opening')
  @Roles('admin', 'lead')
  async decideLateOpening(
    @Param('id') id: string,
    @Body() body: { decision?: string },
    @Req() req: AuthedRequest,
  ) {
    const decision = body.decision;
    if (decision !== 'accepted' && decision !== 'rejected') {
      throw new BadRequestException('decision must be accepted or rejected');
    }
    const ctx = await this.scope.resolve(req.authUser);
    return this.db.tx(async (tx) => {
      await tx.query('SELECT id FROM work_items WHERE id = $1 FOR UPDATE', [id]);
      const existing = await getWorkItem(tx, id);
      if (!existing) {
        return { ok: false, message: 'ไม่พบใบงาน' };
      }
      ctx.assertCanAccessTicket(existing);
      if (existing.assigneeId === ctx.selfId) {
        throw new ForbiddenException('ยืนยันวันส่งของใบตัวเองไม่ได้ ให้หัวหน้าคนอื่นยืนยัน');
      }
      if (!existing.lateOpening?.sentOn) {
        return { ok: false, message: 'ใบนี้ไม่มีวันส่งจริงก่อนวันเปิดใบให้ยืนยัน' };
      }
      if (existing.closed && existing.closedOn && (await lockedPeriodCheck(tx))(existing.closedOn)) {
        return { ok: false, message: 'คะแนนงวดนี้ล็อกแล้ว จึงเปลี่ยนวันส่งไม่ได้' };
      }
      const ticket = await upsertWorkItem(tx, withLateOpeningDecision(existing, decision, ctx.selfId));
      await refreshTicketScore(tx, ticket, 'late-opening');
      await tx.query('INSERT INTO audit_log (actor_id, action, target, detail) VALUES ($1, $2, $3, $4)', [
        ctx.selfId,
        'work_item.late_opening',
        id,
        JSON.stringify({
          decision,
          sentOn: existing.lateOpening.sentOn,
          openedOn: existing.lateOpening.openedOn,
          weekOffsetFrom: existing.weekOffset,
          weekOffsetTo: ticket.weekOffset,
        }),
      ]);
      return { ok: true, ticket };
    });
  }

  @Patch(':id/qa-readiness')
  @Roles('admin', 'lead')
  async setQaReadiness(
    @Param('id') id: string,
    @Body() body: { stars?: number },
    @Req() req: AuthedRequest,
  ) {
    const stars = opinionStarsOrNull(body.stars);
    if (stars == null) {
      throw new BadRequestException('stars must be an integer from 1 to 5');
    }
    const ctx = await this.scope.resolve(req.authUser);
    const existing = await getWorkItem(this.db, id);
    if (!existing) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(existing);
    const saved = await upsertWorkItem(this.db, { ...existing, qaReadinessStars: stars });
    await this.db.audit(ctx.selfId, 'work_item.qa_readiness', id, { stars });
    return { ok: true, ticket: saved };
  }

  @Patch(':id')
  @Roles('admin', 'lead', 'member')
  async replace(
    @Param('id') id: string,
    @Body() body: { ticket?: Ticket },
    @Req() req: AuthedRequest,
  ) {
    if (!body.ticket || body.ticket.id !== id) {
      return { ok: false, message: 'ticket.id must match path' };
    }
    const ctx = await this.scope.resolve(req.authUser);
    const existing = await getWorkItem(this.db, id);
    if (!existing) {
      return { ok: false, message: 'not found' };
    }
    ctx.assertCanAccessTicket(existing, { allowUnassignedForMember: false });

    // A myProject ticket's stage follows its OpenProject status (sync re-applies it), so a board
    // move must change the status on myProject first. Skip when the client sent its own opStatus.
    const requestedStatus = workflowStatusOf(body.ticket);
    const currentStatus = workflowStatusOf(existing);
    const sameOpStatus =
      (body.ticket.opStatus ?? '').trim().toLowerCase() === (existing.opStatus ?? '').trim().toLowerCase();
    if (statusFollowsMyProject(existing) && requestedStatus !== currentStatus && sameOpStatus) {
      const moveCheck = canMoveWorkflowByRole(ctx.access, currentStatus, requestedStatus);
      if (!moveCheck.ok) {
        throw new ForbiddenException(moveCheck.message);
      }
      if (ctx.access === 'member') {
        if (existing.assigneeId !== ctx.selfId) {
          throw new ForbiddenException('สมาชิกแก้ไขได้เฉพาะใบงานที่มอบหมายให้ตนเอง');
        }
        if (requestedStatus === 'Done') {
          throw new ForbiddenException('สมาชิกไม่สามารถปิดใบงานเป็น Done ได้ด้วยตนเอง');
        }
      }
      const registry = await getMasterRegistrySnapshot(this.db, { activeOnly: false });
      const moved = await this.openProject.writebackWorkflowStatus(
        existing.opId,
        requestedStatus,
        opStatusCandidatesForStage(registry.statuses, requestedStatus),
      );
      if (!moved.ok) {
        await this.db.audit(ctx.selfId, 'work_item.status_writeback_failed', id, {
          opId: existing.opId,
          fromStatus: currentStatus,
          toStatus: requestedStatus,
          error: moved.message,
        });
        return {
          ok: false,
          message: moved.message,
          ...(moved.writebackDisabled ? { writebackDisabled: true } : {}),
        };
      }
      await this.db.audit(ctx.selfId, 'work_item.status_writeback', id, {
        opId: existing.opId,
        fromStatus: currentStatus,
        toStatus: requestedStatus,
        opStatus: moved.status.name,
        opStatusId: moved.status.id,
      });
      await this.openProject.noteActor(existing.opId, await this.myProjectActor(ctx), `เปลี่ยนสถานะเป็น ${moved.status.name}`);
      body.ticket = { ...body.ticket, opStatus: moved.status.name };
    }

    const incomingOpStatus = body.ticket.opStatus?.trim();
    const incomingOpType = body.ticket.opType?.trim();
    const masterSnapshot =
      incomingOpStatus || incomingOpType
        ? await getMasterRegistrySnapshot(this.db, { activeOnly: false })
        : null;
    const statusPatch =
      masterSnapshot && incomingOpStatus
        ? applyMasterStatusToTicketPatch(masterSnapshot.statuses, incomingOpStatus)
        : null;
    const matchedOpType =
      masterSnapshot && incomingOpType
        ? masterSnapshot.types.find(
            (t) => t.name.trim().toLowerCase() === incomingOpType.toLowerCase(),
          )
        : undefined;

    const fromStatus = workflowStatusOf(existing);
    const toStatus = statusPatch ? statusPatch.workflowStatus : workflowStatusOf(body.ticket);
    const roleCheck = canMoveWorkflowByRole(ctx.access, fromStatus, toStatus);
    if (!roleCheck.ok) {
      throw new ForbiddenException(roleCheck.message);
    }

    const enteringQa =
      (statusPatch?.isFairCutoff || toStatus === 'Ready for QA') &&
      fromStatus !== 'Ready for QA' &&
      !existing.readyForQaAt;
    const enteringReopen =
      (statusPatch?.isReopenTrigger || toStatus === 'Reopened') && fromStatus !== 'Reopened';

    let nextTicket: Ticket;
    if (ctx.access === 'member') {
      if (existing.assigneeId !== ctx.selfId) {
        throw new ForbiddenException('สมาชิกแก้ไขได้เฉพาะใบงานที่มอบหมายให้ตนเอง');
      }
      if (body.ticket.closed === true || statusPatch?.isClosed || toStatus === 'Done') {
        throw new ForbiddenException('สมาชิกไม่สามารถปิดใบงานเป็น Done ได้ด้วยตนเอง');
      }
      const nextActualMd =
        typeof body.ticket.actualMd === 'number' && Number.isFinite(body.ticket.actualMd) && body.ticket.actualMd >= 0
          ? body.ticket.actualMd
          : existing.actualMd;
      const nextMrLink =
        body.ticket.mrLink === undefined
          ? existing.mrLink
          : body.ticket.mrLink.trim() === ''
            ? ''
            : (sanitizeEvidenceUrl(body.ticket.mrLink) ?? '');
      nextTicket = {
        ...existing,
        workflowStatus: statusPatch?.workflowStatus ?? body.ticket.workflowStatus ?? existing.workflowStatus,
        opStatus: statusPatch?.opStatus ?? body.ticket.opStatus ?? existing.opStatus,
        actualMd: nextActualMd,
        actualStartOn:
          body.ticket.actualStartOn !== undefined ? body.ticket.actualStartOn : existing.actualStartOn,
        mrLink: nextMrLink,
        dodChecklist:
          body.ticket.dodChecklist !== undefined ? body.ticket.dodChecklist : existing.dodChecklist,
        bugCause: body.ticket.bugCause !== undefined ? body.ticket.bugCause : existing.bugCause,
        pocResult: body.ticket.pocResult !== undefined ? body.ticket.pocResult : existing.pocResult,
        blocker: typeof body.ticket.blocker === 'boolean' ? body.ticket.blocker : existing.blocker,
        note: body.ticket.note !== undefined ? body.ticket.note : existing.note,
        reopenCount:
          enteringReopen && body.ticket.reopenCount === existing.reopenCount
            ? (existing.reopenCount ?? 0) + 1
            : existing.reopenCount,
        // Fair Cutoff: คำนวณฝั่งเซิร์ฟเวอร์เฉพาะตอนเข้า Ready for QA ครั้งแรก ห้ามส่งย้อนหลังเอง
        readyForQaAt:
          enteringQa && !existing.readyForQaAt ? new Date().toISOString() : existing.readyForQaAt,
        devDeliveredOn:
          enteringQa && !existing.devDeliveredOn ? todayInBangkok() : existing.devDeliveredOn,
      };
    } else {
      if (
        !ctx.isAdmin &&
        body.ticket.assigneeId?.trim() &&
        body.ticket.assigneeId !== existing.assigneeId
      ) {
        ctx.assertCanAccessPerson(body.ticket.assigneeId);
      }
      nextTicket = {
        ...body.ticket,
        id: existing.id,
        workflowStatus: statusPatch?.workflowStatus ?? body.ticket.workflowStatus,
        opStatus: statusPatch?.opStatus ?? body.ticket.opStatus,
        closed: statusPatch ? statusPatch.isClosed : body.ticket.closed,
        closedOn: statusPatch
          ? statusPatch.isClosed
            ? (body.ticket.closedOn ?? existing.closedOn ?? todayInBangkok())
            : null
          : body.ticket.closedOn,
        ...(matchedOpType
          ? {
              type: matchedOpType.scoringCategory,
              ...(matchedOpType.opTypeId != null ? { opTypeId: matchedOpType.opTypeId } : {}),
            }
          : {}),
        reopenCount:
          enteringReopen && body.ticket.reopenCount === existing.reopenCount
            ? (existing.reopenCount ?? 0) + 1
            : body.ticket.reopenCount,
        readyForQaAt:
          enteringQa && !existing.readyForQaAt ? new Date().toISOString() : body.ticket.readyForQaAt,
        devDeliveredOn:
          enteringQa && !existing.devDeliveredOn ? todayInBangkok() : body.ticket.devDeliveredOn,
        // ป้องกันการเขียนทับ firstDueOn ที่มีอยู่แล้วจาก PATCH ทั่วไป (ยกเว้น admin หรือคำสั่ง shift)
        firstDueOn:
          ctx.isAdmin || !existing.firstDueOn
            ? body.ticket.firstDueOn
            : existing.firstDueOn,
        // เปลี่ยนได้ทาง :id/late-opening เท่านั้น
        lateOpening: existing.lateOpening,
        // ดาวความพร้อมส่งมอบเป็นความเห็น QA — คงค่าเดิมถ้า PATCH ทั่วไปไม่ได้ส่งดาวที่ถูกต้อง
        qaReadinessStars:
          opinionStarsOrNull(body.ticket.qaReadinessStars) ?? existing.qaReadinessStars ?? null,
      };
      nextTicket.sizeSource ??= existing.sizeSource;
      nextTicket.estimateSource ??= existing.estimateSource;
      // แก้ Estimate ของใบงานซิงก์ที่ myProject ยังไม่มีชั่วโมงประมาณ = Lead กำหนดเอง (ซิงก์ไม่ทับ)
      if (existing.estimateSource !== 'op' && nextTicket.estimateMd > 0 && nextTicket.estimateMd !== existing.estimateMd) {
        nextTicket.estimateSource = 'lead';
      }
      // แก้ขนาดใบงานที่ซิงก์มา = Lead กำหนดเอง ซิงก์ครั้งหน้าจะไม่ทับ (ยกเว้นมีฟิลด์ขนาดบน myProject)
      if (existing.sizeSource && existing.sizeSource !== 'cf' && nextTicket.size !== existing.size) {
        nextTicket.sizeSource = 'lead';
      }
    }

    const saved = await this.db.tx(async (tx) => {
      const upserted = await upsertWorkItem(tx, nextTicket);
      const finalStatus = workflowStatusOf(upserted);
      if (fromStatus !== finalStatus) {
        const nowIso = new Date().toISOString();
        await closeOpenStageLog(tx, id, nowIso);
        const stageLog: TicketStageLog = {
          id: `slog-${id}-${randomUUID()}`,
          ticketId: id,
          fromStatus,
          toStatus: finalStatus,
          changedBy: ctx.selfId,
          blockingTeam:
            upserted.blocker || upserted.varianceCode === 'BLK' || upserted.varianceCode === 'ENV'
              ? 'INFRA'
              : null,
          blockerFlag:
            upserted.varianceCode !== 'NONE' ? upserted.varianceCode : upserted.blocker ? 'BLK' : 'NONE',
          enteredAt: nowIso,
          exitedAt: null,
          durationHours: null,
        };
        await insertStageLog(tx, stageLog);
      }
      return upserted;
    });
    const finalStatus = workflowStatusOf(saved);
    await this.db.audit(ctx.selfId, 'work_item.replace', id, {
      fromStatus,
      toStatus: finalStatus,
    });
    if (isQaBounce(fromStatus, finalStatus)) {
      // P22-3: tell the assignee their ticket came back from QA.
      await this.notifications?.qaBounced([
        { ticket: saved, from: fromStatus, to: finalStatus, actorId: ctx.selfId, dedupeKey: `qa-bounce:${id}:board:${randomUUID()}` },
      ]);
    }
    return { ok: true, ticket: saved };
  }

  @Post(':id/assign')
  @Roles('admin', 'lead')
  async assign(
    @Param('id') id: string,
    @Body() body: { assigneeId?: string },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const assigneeId = body.assigneeId?.trim() ?? '';
    if (!assigneeId) {
      return { ok: false, message: 'assigneeId required' };
    }
    ctx.assertCanAccessPerson(assigneeId);
    const person = await getPerson(this.db, assigneeId);
    if (!person) {
      return { ok: false, message: 'person not found' };
    }
    const ticket = await getWorkItem(this.db, id);
    if (!ticket || ticket.assigneeId !== '') {
      return { ok: false, message: 'ticket missing or already assigned' };
    }
    ctx.assertCanAccessTicket(ticket);
    let saved = await upsertWorkItem(this.db, assignedTo(ticket, assigneeId));
    await this.db.audit(ctx.selfId, 'work_item.assign', id, { assigneeId });

    let writebackError: string | undefined;
    const opId = saved.opId;
    const opUserId = person.openprojectUserId ?? null;
    if (
      this.config.openproject.writeback &&
      saved.source === 'openproject' &&
      typeof opId === 'number' &&
      typeof opUserId === 'number'
    ) {
      const err = await this.openProject.writebackOwner(opId, opUserId);
      if (err) {
        writebackError = err;
        await this.db.audit(ctx.selfId, 'work_item.assign_writeback_failed', id, {
          opId,
          opUserId,
          error: err,
        });
      } else {
        await this.db.audit(ctx.selfId, 'work_item.assign_writeback', id, { opId, opUserId });
        await this.openProject.noteActor(opId, await this.myProjectActor(ctx), 'มอบหมายงาน');
        saved = (await getWorkItem(this.db, id)) ?? saved;
      }
    }

    return writebackError ? { ok: true, ticket: saved, writebackError } : { ok: true, ticket: saved };
  }

  /**
   * Takes back a queue assignment the caller made a moment ago («เลิกทำ» in the toast). Not a
   * general unassign: see assignUndoRefusal for when it is refused.
   */
  @Post(':id/unassign')
  @Roles('admin', 'lead')
  async undoAssign(
    @Param('id') id: string,
    @Body() body: { expectedAssigneeId?: string },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const expectedAssigneeId = body.expectedAssigneeId?.trim() ?? '';
    const ticket = await getWorkItem(this.db, id);
    if (ticket) ctx.assertCanAccessTicket(ticket);
    const trail = await this.db.query<{ action: string; actor_id: string | null; at: Date; assignee_id: string | null }>(
      `SELECT action, actor_id, at, detail->>'assigneeId' AS assignee_id
         FROM audit_log
        WHERE target = $1 AND action IN ('work_item.assign', 'work_item.assign_writeback')
        ORDER BY id DESC
        LIMIT 4`,
      [id],
    );
    const lastAssignAt = trail.findIndex((row) => row.action === 'work_item.assign');
    const last = lastAssignAt >= 0 ? trail[lastAssignAt]! : null;
    const refusal = assignUndoRefusal({
      currentAssigneeId: ticket ? ticket.assigneeId : null,
      expectedAssigneeId,
      closed: !!ticket?.closed,
      lastAssign: last
        ? { actorId: last.actor_id, assigneeId: last.assignee_id ?? '', atMs: new Date(last.at).getTime() }
        : null,
      // Rows are newest first: a writeback row before the assign row was written after it.
      writtenBack: lastAssignAt > 0 && trail.slice(0, lastAssignAt).some((row) => row.action === 'work_item.assign_writeback'),
      callerId: ctx.selfId,
      nowMs: Date.now(),
    });
    if (refusal || !ticket) {
      return { ok: false, message: refusal ?? 'ไม่พบใบงาน' };
    }
    const saved = await upsertWorkItem(this.db, unassigned(ticket));
    await this.db.audit(ctx.selfId, 'work_item.unassign', id, { assigneeId: expectedAssigneeId, reason: 'undo' });
    return { ok: true, ticket: saved };
  }

  @Post(':id/dates')
  @Roles('admin', 'lead')
  async updateDates(
    @Param('id') id: string,
    @Body() body: { startDate?: string | null; dueDate?: string | null },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(ticket);
    const edited = applyGanttDateEdit(ticket, {
      startDate: body.startDate,
      dueDate: body.dueDate,
    });
    if (!edited.ok) {
      return { ok: false, message: edited.message };
    }
    const saved = await upsertWorkItem(this.db, edited.ticket);
    await this.db.audit(ctx.selfId, 'work_item.dates', id, {
      startDate: saved.actualStartOn ?? null,
      dueDate: saved.dueOn ?? null,
      firstDueOn: saved.firstDueOn ?? null,
    });

    let writebackError: string | undefined;
    const opId = saved.opId;
    if (this.config.openproject.writeback && saved.source === 'openproject' && typeof opId === 'number') {
      const err = await this.openProject.writebackDates(opId, {
        startDate: saved.actualStartOn ?? null,
        dueDate: saved.dueOn ?? null,
      });
      if (err) {
        writebackError = err;
        await this.db.audit(ctx.selfId, 'work_item.dates_writeback_failed', id, {
          opId,
          error: err,
        });
      } else {
        await this.db.audit(ctx.selfId, 'work_item.dates_writeback', id, { opId });
        await this.openProject.noteActor(opId, await this.myProjectActor(ctx), 'แก้วันเริ่ม/วันส่ง');
      }
    }

    return writebackError ? { ok: true, ticket: saved, writebackError } : { ok: true, ticket: saved };
  }

  @Post('md-mandate/detect-wip')
  @Roles('admin', 'lead', 'member')
  async detectWip(
    @Body() body: { assigneeId: string; excludeTicketId?: string },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    ctx.assertCanAccessPerson(body.assigneeId);
    const tickets = await listOpenWorkItemsByAssignee(this.db, body.assigneeId);
    const active = detectActiveWipTickets(tickets, body.assigneeId, body.excludeTicketId);
    return { ok: true, activeTickets: active };
  }

  @Post('md-mandate/shift')
  @Roles('admin', 'lead')
  async shiftForMdMandate(
    @Body()
    body: {
      mdTicketId: string;
      targetTicketIds: string[];
      shiftDays: number;
    },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    if (!Array.isArray(body.targetTicketIds) || body.targetTicketIds.length === 0) {
      throw new BadRequestException('targetTicketIds must be a non-empty array');
    }
    const uniqueTargets = [...new Set(body.targetTicketIds.map((x) => String(x).trim()).filter(Boolean))];
    if (uniqueTargets.length === 0 || uniqueTargets.length > 50) {
      throw new BadRequestException('targetTicketIds must contain 1 to 50 items');
    }
    const mdTicket = await getWorkItem(this.db, body.mdTicketId);
    if (!mdTicket) {
      return { ok: false, message: 'ไม่พบใบงาน MD Mandate' };
    }
    ctx.assertCanAccessTicket(mdTicket);

    const rawShift =
      typeof body.shiftDays === 'number' && Number.isFinite(body.shiftDays) && body.shiftDays > 0
        ? Math.ceil(body.shiftDays)
        : Math.max(1, Math.ceil(mdTicket.estimateMd || 1));
    const shiftDays = Math.min(90, Math.max(1, rawShift));
    const nowIso = new Date().toISOString();
    const shiftedItems = await this.db.tx(async (tx) => {
      const items: {
        ticket: Ticket;
        saved: Ticket;
        originalFirstDueOn: string | null;
        newFirstDueOn: string | null;
        newDueOn: string | null;
      }[] = [];

      for (const targetId of uniqueTargets) {
        const ticket = await getWorkItem(tx, targetId);
        if (!ticket) continue;
        ctx.assertCanAccessTicket(ticket);

        const originalFirstDueOn = ticket.originalFirstDueOn || ticket.firstDueOn || null;
        // Skip the assignee's own full-day leave as well as weekends and company holidays.
        const daysOff = personDaysOff(ticket.assigneeId ? await listLeaves(tx, ticket.assigneeId) : []);
        const newFirstDueOn = addWorkingDays(ticket.firstDueOn || originalFirstDueOn, shiftDays, daysOff);
        const newDueOn = addWorkingDays(ticket.dueOn || ticket.firstDueOn, shiftDays, daysOff);

        const pausedTicket: Ticket = {
          ...ticket,
          isPaused: true,
          pausedReason: 'Paused (By MD Mandate)',
          originalFirstDueOn,
          firstDueOn: newFirstDueOn,
          dueOn: newDueOn,
          pausedAt: nowIso,
          pausedDays: (ticket.pausedDays || 0) + shiftDays,
          pausedByTicketId: mdTicket.id,
        };

        const saved = await upsertWorkItem(tx, pausedTicket);
        if (ticket.firstDueOn && newFirstDueOn) {
          const dueShift: TicketDueShift = {
            id: `shift-${targetId}-${randomUUID()}`,
            ticketId: targetId,
            previousFirstDueOn: ticket.firstDueOn,
            newFirstDueOn,
            shiftDays,
            reason: `MD Mandate pause from ${mdTicket.id}`,
            status: 'APPROVED',
            approvedBy: ctx.selfId,
            approvedAt: nowIso,
            createdAt: nowIso,
          };
          await insertDueShift(tx, dueShift);
        }
        items.push({ ticket, saved, originalFirstDueOn, newFirstDueOn, newDueOn });
      }
      return items;
    });

    const updatedTickets = shiftedItems.map((x) => x.saved);
    for (const item of shiftedItems) {
      const { ticket, originalFirstDueOn, newFirstDueOn, newDueOn } = item;
      if (ticket.opId && this.config.openproject.writeback) {
        await this.openProject.writebackDates(ticket.opId, { dueDate: newDueOn });
        const approverName = req.authUser?.person.nickname || 'Admin/Lead';
        const commentMarkdown = [
          `⚡ **[MD Central Sync — Auto-Shift Notification]**`,
          `- **การดำเนินการ:** ขยายกำหนดส่งออกไป **+${shiftDays} วันทำงาน** (กำหนดส่งเดิม: \`${ticket.dueOn || ticket.firstDueOn || '-'}\` → กำหนดส่งใหม่: \`${newDueOn}\`)`,
          `- **สาเหตุอ้างอิง:** ผู้รับผิดชอบได้รับมอบหมายงานด่วนสั่งตรงจาก MD ใบงานเลขที่ **#${mdTicket.opId ?? mdTicket.id}** (*${mdTicket.title}*)`,
          `- **สถานะ KPI ภายในทีม R&D:** หยุดเวลาใบงานนี้ชั่วคราว (Paused) และยกเว้นการหักคะแนนความตรงต่อเวลา (อนุมัติโดย: ${approverName})`,
        ].join('\n');
        await this.openProject.postActivity(ticket.opId, commentMarkdown);
      }

      await this.db.audit(ctx.selfId, 'work_item.md_mandate_shift', ticket.id, {
        mdTicketId: mdTicket.id,
        shiftDays,
        originalFirstDueOn,
        newFirstDueOn,
      });
    }

    return { ok: true, updatedTickets, shiftDays };
  }

  @Post('md-mandate/resume')
  @Roles('admin', 'lead')
  async resumeTicket(
    @Body() body: { ticketId: string },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, body.ticketId);
    if (!ticket) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(ticket);

    const resumedTicket: Ticket = {
      ...ticket,
      isPaused: false,
      pausedReason: null,
      pausedAt: null,
    };

    const saved = await upsertWorkItem(this.db, resumedTicket);
    await this.db.audit(ctx.selfId, 'work_item.md_mandate_resume', body.ticketId, {
      pausedDays: saved.pausedDays,
    });

    return { ok: true, ticket: saved };
  }
}

const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
]);

const SAFE_INLINE_TEXT_MIMES = new Set([
  'text/plain',
  'text/csv',
  'application/json',
  'text/markdown',
  'text/x-log',
]);

function previewKindFor(
  contentType: string,
  fileName: string,
): 'image' | 'pdf' | 'text' | 'video' | 'audio' | 'none' {
  const mime = (contentType || '').split(';')[0].trim().toLowerCase();
  const ext = (fileName || '').split('.').pop()?.toLowerCase() ?? '';
  if (SAFE_INLINE_IMAGE_MIMES.has(mime)) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (SAFE_INLINE_TEXT_MIMES.has(mime)) return 'text';
  if (mime === 'video/mp4' || mime === 'video/webm') return 'video';
  if (mime === 'audio/mpeg' || mime === 'audio/ogg' || mime === 'audio/wav') return 'audio';
  if (!mime || mime === 'application/octet-stream') {
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'].includes(ext)) return 'image';
    if (ext === 'pdf') return 'pdf';
    if (['txt', 'csv', 'json', 'log', 'md'].includes(ext)) return 'text';
    if (['mp4', 'webm'].includes(ext)) return 'video';
    if (['mp3', 'ogg', 'wav'].includes(ext)) return 'audio';
  }
  return 'none';
}

function idFromHrefSafe(href: string | null | undefined): number | null {
  if (!href) return null;
  const match = /\/(\d+)(?:\?|$)/.exec(href);
  return match ? Number(match[1]) : null;
}

/** Convert decimal hours to ISO-8601 duration (e.g. 1.5 → PT1H30M). */
function hoursToIsoDuration(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0 && m === 0) return 'PT0S';
  if (m === 0) return `PT${h}H`;
  if (h === 0) return `PT${m}M`;
  return `PT${h}H${m}M`;
}

export function csvEscape(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function ticketsToCsv(tickets: readonly Ticket[]): string {
  const headers = [
    'id',
    'title',
    'track',
    'type',
    'opType',
    'module',
    'size',
    'assigneeId',
    'workflowStatus',
    'estimateMd',
    'actualMd',
    'closed',
    'dueOn',
    'firstDueOn',
    'closedOn',
    'opProject',
    'reviewRounds',
    'reopenCount',
  ];
  const lines = [headers.join(',')];
  for (const t of tickets) {
    lines.push(
      [
        t.id,
        t.title ?? '',
        t.track,
        t.type,
        t.opType ?? '',
        t.module ?? '',
        t.size,
        t.assigneeId ?? '',
        workflowStatusOf(t),
        t.estimateMd,
        t.actualMd,
        t.closed ? '1' : '0',
        t.dueOn ?? '',
        t.firstDueOn ?? '',
        t.closedOn ?? '',
        t.opProject ?? '',
        t.reviewRounds,
        t.reopenCount,
      ]
        .map(csvEscape)
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
