import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  computeHandoffSlaSummary,
  computeQualityAuditSummary,
  computeThreeWayTimeAudit,
  runPreflightChecklist,
  simulateDisputeImpact,
} from '../../../shared/domain/multi-team';
import {
  DISPUTE_NO_SCORE_MESSAGE,
  DISPUTE_SELF_REVIEW_MESSAGE,
  canReviewDispute,
  isDisputable,
} from '../../../shared/domain/dispute-rules';
import { leaveSyncStatus } from '../data/data-sources.repo';
import { CENTRAL_DESTINATION, routeAlert } from '../../../shared/domain/alert-routing';
import { EmployeeLeave, TicketAllocation, TicketDispute } from '../../../shared/domain/models';
import { opinionStarsOrNull } from '../../../shared/domain/opinion-stars';
import { LEAVE_TYPES, normalizeLeaveType } from '../../../shared/domain/leaves';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { compareByField, parseListQuery, toListPageResult } from '../common/list-query';
import { sanitizeEvidenceUrl } from '../common/security';
import { APP_CONFIG, AppConfig } from '../config';
import {
  deleteLeave,
  getDispute,
  getLeave,
  insertDispute,
  listAllocations,
  listDisputes,
  listLeaves,
  listStageLogs,
  nextDisputeCode,
  replaceAllocations,
  resolveDisputeRow,
  upsertLeave,
} from '../data/multi-team.repo';
import { getPerson } from '../data/people.repo';
import { loadAlertRouting } from '../data/alert-routes.repo';
import { getSettings } from '../data/settings.repo';
import { getWorkItem, listWorkItems, upsertWorkItem } from '../data/work-items.repo';
import { Db } from '../db/db.service';
import { TeamsOutboxService } from '../integrations/teams/teams-outbox.service';
import { NotificationsService } from '../notifications/notifications.service';
import { refreshTicketScore } from '../scoring/score-ledger.service';

const ALLOWED_DISPUTE_FLAGS = new Set(['REQ', 'BLK', 'ENV']);

@Controller('api/v2')
export class V2EnterpriseController {
  constructor(
    private readonly db: Db,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: TeamsOutboxService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  @Get('work/handoff-sla')
  async getHandoffSla(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const [tickets, stageLogs] = await Promise.all([
      listWorkItems(this.db),
      listStageLogs(this.db),
    ]);
    const scopedTickets = ctx.isAdmin ? tickets : tickets.filter((t) => ctx.canAccessTicket(t));
    const scopedTicketIds = new Set(scopedTickets.map((t) => t.id));
    const scopedStageLogs = ctx.isAdmin
      ? stageLogs
      : stageLogs.filter((l) => scopedTicketIds.has(l.ticketId));
    const report = computeHandoffSlaSummary(scopedTickets, scopedStageLogs, ctx.visiblePeople);
    return { ok: true, ...report };
  }

  @Roles('admin', 'lead')
  @Post('work/handoff-ping/:ticketId')
  async pingHandoff(
    @Param('ticketId') ticketId: string,
    @Body() body: { target?: string; message?: string },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, ticketId);
    if (!ticket) {
      return { ok: false, sent: false, ticketId, message: 'ไม่พบใบงานที่ระบุ' };
    }
    ctx.assertCanAccessTicket(ticket);

    const messageText = (
      body.message?.trim() ||
      `แจ้งเตือนการส่งต่องาน ${ticketId}${body.target ? ` ถึง ${body.target}` : ''} เกิน SLA`
    ).slice(0, 1000);

    // P22-3: ping the ticket's team channel when that team has its own webhook.
    const settings = await getSettings(this.db);
    const { routing } = await loadAlertRouting(this.db, settings.openprojectProjectCatalog ?? []);
    const route = routeAlert(ticket, routing);
    const teamId = route.destination === CENTRAL_DESTINATION ? null : route.destination;
    const webhookUrl = await this.outbox.webhookUrl(teamId);

    let sent = false;
    let sendError: string | undefined;
    if (webhookUrl) {
      const outcome = await this.outbox.sendTeams(
        `**Handoff SLA Ping**\n- ใบงาน: **${ticketId}**\n- ข้อความ: ${messageText}`,
        'handoff.ping',
        req.authUser?.person.id ?? null,
        { teamId },
      );
      sent = outcome.sent;
      if (!outcome.sent) {
        sendError = outcome.queued ? `${outcome.error} (ระบบจะลองส่งใหม่อัตโนมัติ)` : outcome.error;
      }
    } else {
      sendError = 'ยังไม่ได้ตั้งค่า TEAMS_WEBHOOK_URL';
    }

    await this.db.audit(req.authUser?.person.id ?? null, 'handoff.ping', ticketId, {
      target: body.target,
      message: messageText,
      sent,
      sendError,
    });

    return {
      ok: !sendError || sent,
      sent,
      sentAt: new Date().toISOString(),
      ticketId,
      message: sent
        ? `ส่งการแจ้งเตือน Teams สำหรับใบงาน ${ticketId} สำเร็จ`
        : `บันทึกการ Ping แล้ว${sendError ? ` (${sendError})` : ''}`,
      sendError,
    };
  }

  @Roles('admin', 'lead')
  @Get('quality/audit')
  async getQualityAudit(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const tickets = await listWorkItems(this.db);
    const scopedTickets = ctx.isAdmin ? tickets : tickets.filter((t) => ctx.canAccessTicket(t));
    const report = computeQualityAuditSummary(scopedTickets, ctx.visiblePeople);
    return { ok: true, ...report };
  }

  @Roles('admin', 'lead')
  @Patch('tickets/:id/allocations')
  async saveAllocations(
    @Param('id') id: string,
    @Body() body: { allocations: TicketAllocation[] },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (!ticket) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(ticket);
    if (!Array.isArray(body.allocations)) {
      throw new BadRequestException('allocations must be an array');
    }
    if (body.allocations.length > 50) {
      throw new BadRequestException('allocations cannot exceed 50 rows');
    }
    for (const a of body.allocations) {
      if (!a || typeof a.userId !== 'string' || !a.userId.trim()) {
        throw new BadRequestException('allocation userId is required');
      }
      ctx.assertCanAccessPerson(a.userId);
      if (
        !Number.isFinite(Number(a.estimatedMd)) ||
        Number(a.estimatedMd) < 0 ||
        !Number.isFinite(Number(a.actualMd)) ||
        Number(a.actualMd) < 0
      ) {
        throw new BadRequestException('allocation estimatedMd/actualMd must be non-negative numbers');
      }
    }
    const allocations = body.allocations.map((a) => ({
      ...a,
      userId: a.userId.trim(),
      estimatedMd: Number(a.estimatedMd),
      actualMd: Number(a.actualMd),
      ticketId: id,
      id: a.id || `alloc-${id}-${a.userId.trim()}-${a.subRole ?? 'main'}`,
    }));
    const saved = await this.db.tx(async (tx) => {
      const nextAllocs = await replaceAllocations(tx, id, allocations);
      await upsertWorkItem(tx, {
        ...ticket,
        isSplitEffort: nextAllocs.length > 0,
        allocations: nextAllocs,
      });
      return nextAllocs;
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'ticket.allocations.update', id, {
      count: saved.length,
    });
    return { ok: true, ticketId: id, allocations: saved };
  }

  @Get('tickets/:id/allocations')
  async getAllocations(@Param('id') id: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, id);
    if (ticket) {
      ctx.assertCanAccessTicket(ticket);
    }
    const allocations = await listAllocations(this.db, id);
    return { ok: true, allocations };
  }

  @Roles('admin', 'lead')
  @Get('analytics/time-audit')
  async getTimeAudit(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const tickets = await listWorkItems(this.db);
    const scopedTickets = ctx.isAdmin ? tickets : tickets.filter((t) => ctx.canAccessTicket(t));
    const report = computeThreeWayTimeAudit(scopedTickets, ctx.visiblePeople);
    return { ok: true, ...report };
  }

  @Get('disputes')
  async getDisputes(
    @Req() req: AuthedRequest,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('statusScope') statusScope?: string,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const listQuery = parseListQuery(
      { q, page, pageSize, sort, dir, statusScope },
      { defaultSort: 'createdAt', defaultDir: 'desc', defaultPageSize: 25 },
    );
    const requesterId = ctx.access === 'member' ? ctx.selfId : undefined;
    let disputes = await listDisputes(this.db, requesterId);
    if (!ctx.isAdmin && ctx.allowedPersonIds) {
      disputes = disputes.filter((d) => ctx.allowedPersonIds!.has(d.requesterId));
    }

    if (listQuery.statusScope === 'unclosed') {
      disputes = disputes.filter((d) => d.status === 'PENDING');
    } else if (listQuery.statusScope === 'closed') {
      disputes = disputes.filter((d) => d.status !== 'PENDING');
    }

    if (listQuery.q) {
      const needle = listQuery.q.toLowerCase();
      disputes = disputes.filter(
        (d) =>
          d.id.toLowerCase().includes(needle) ||
          d.disputeCode.toLowerCase().includes(needle) ||
          d.ticketId.toLowerCase().includes(needle) ||
          d.reason.toLowerCase().includes(needle) ||
          d.status.toLowerCase().includes(needle),
      );
    }

    const sortField = listQuery.sort || 'createdAt';
    disputes = disputes
      .slice()
      .sort((a, b) => compareByField(a, b, sortField, listQuery.dir));

    const pageResult = toListPageResult(disputes, listQuery);
    return {
      ok: true,
      ...pageResult,
      disputes: pageResult.items,
      result: pageResult.items,
      count: pageResult.total,
    };
  }

  @Post('disputes')
  async createDispute(
    @Body()
    body: {
      ticketId: string;
      requestedFlag: 'REQ' | 'BLK' | 'ENV';
      reason: string;
      evidenceUrl?: string;
      opinionStars?: number;
    },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticketId = typeof body.ticketId === 'string' ? body.ticketId.trim() : '';
    if (!ticketId) {
      throw new BadRequestException('ticketId is required');
    }
    if (!ALLOWED_DISPUTE_FLAGS.has(body.requestedFlag)) {
      throw new BadRequestException('requestedFlag must be REQ, BLK, or ENV');
    }
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason || reason.length > 2000) {
      throw new BadRequestException('reason is required (max 2000 characters)');
    }
    const opinionStars = opinionStarsOrNull(body.opinionStars);
    if (opinionStars == null) {
      throw new BadRequestException('opinionStars must be an integer from 1 to 5');
    }
    const ticket = await getWorkItem(this.db, ticketId);
    if (!ticket) {
      return { ok: false, message: 'ไม่พบใบงาน' };
    }
    ctx.assertCanAccessTicket(ticket);
    if (ctx.access === 'member' && ticket.assigneeId !== ctx.selfId) {
      throw new ForbiddenException('สมาชิกยื่นคำขอทบทวนคะแนนได้เฉพาะใบงานของตนเอง');
    }

    if (!isDisputable(ticket)) {
      throw new BadRequestException(DISPUTE_NO_SCORE_MESSAGE);
    }

    const person = await getPerson(this.db, ctx.selfId);
    if (!person) {
      return { ok: false, message: 'ไม่พบผู้ยื่นคำขอ' };
    }

    const cleanEvidenceUrl = sanitizeEvidenceUrl(body.evidenceUrl);
    const [tickets, leaves] = await Promise.all([listWorkItems(this.db), listLeaves(this.db)]);
    const personTickets = tickets.filter((t) => t.assigneeId === person.id);
    // Same leave-adjusted plan quota as the person's score elsewhere.
    const sim = simulateDisputeImpact(ticket, person, personTickets, body.requestedFlag, undefined, { leaves });
    const disputeCode = await nextDisputeCode(this.db);
    const dispute: TicketDispute = {
      id: `dsp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      disputeCode,
      ticketId,
      requesterId: person.id,
      requestedFlag: body.requestedFlag,
      reason,
      evidenceUrl: cleanEvidenceUrl,
      scoreBefore: sim.scoreBefore,
      scoreProjected: sim.scoreProjected,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      opinionStars,
    };

    await insertDispute(this.db, dispute);
    await this.db.audit(ctx.selfId, 'dispute.created', dispute.disputeCode, {
      ticketId,
      flag: body.requestedFlag,
      opinionStars,
    });
    // P22-3: the team lead hears about it (bell + team channel).
    await this.notifications?.disputeOpened(dispute, ticket);

    return { ok: true, dispute, simulation: sim };
  }

  @Roles('admin', 'lead')
  @Patch('disputes/:id/resolve')
  async resolveDispute(
    @Param('id') id: string,
    @Body() body: { status: 'APPROVED' | 'REJECTED'; comment?: string },
    @Req() req: AuthedRequest,
  ) {
    if (body.status !== 'APPROVED' && body.status !== 'REJECTED') {
      throw new BadRequestException('status must be APPROVED or REJECTED');
    }
    const ctx = await this.scope.resolve(req.authUser);
    const existing = await getDispute(this.db, id);
    if (!existing) {
      return { ok: false, message: 'ไม่พบคำขอทบทวนคะแนน' };
    }
    if (!canReviewDispute(existing, ctx.selfId)) {
      throw new ForbiddenException(DISPUTE_SELF_REVIEW_MESSAGE);
    }
    ctx.assertCanAccessPerson(existing.requesterId);

    if (existing.status !== 'PENDING') {
      return { ok: false, message: 'คำขอนี้ได้รับการพิจารณาแล้ว', dispute: existing };
    }

    const result = await this.db.tx(async (tx) => {
      const dispute = await resolveDisputeRow(tx, id, body.status, ctx.selfId, body.comment);
      if (!dispute) {
        return null;
      }
      let ticket = null;
      let scoreTotal: number | null | undefined;
      if (body.status === 'APPROVED') {
        const current = await getWorkItem(tx, dispute.ticketId);
        if (current) {
          ticket = await upsertWorkItem(tx, {
            ...current,
            varianceCode: dispute.requestedFlag,
            reopenCount:
              dispute.requestedReopenOverride ??
              (dispute.requestedFlag === 'REQ' || dispute.requestedFlag === 'BLK'
                ? 0
                : current.reopenCount),
            blocker: dispute.requestedFlag === 'BLK' ? false : current.blocker,
          });
          scoreTotal = await refreshTicketScore(tx, ticket, 'dispute');
        }
      }
      return { dispute, ticket, scoreTotal };
    });

    if (!result) {
      throw new ConflictException('คำขอนี้ได้รับการพิจารณาไปแล้ว');
    }
    const { dispute, ticket, scoreTotal } = result;

    await this.db.audit(ctx.selfId, 'dispute.resolve', id, {
      status: body.status,
      comment: body.comment,
      ticketId: dispute.ticketId,
    });
    await this.notifications?.disputeResolved(dispute);

    return {
      ok: true,
      dispute,
      ticket,
      scoreTotal,
      id,
      status: body.status,
      resolvedAt: dispute.resolvedAt,
      reviewerId: dispute.reviewerId,
      reviewerComment: dispute.reviewerComment,
    };
  }

  @Get('leaves')
  async getLeaves(
    @Req() req: AuthedRequest,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('assigneeId') assigneeId?: string,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const listQuery = parseListQuery(
      { q, page, pageSize, sort, dir, assigneeId },
      { defaultSort: 'leaveDate', defaultDir: 'desc', defaultPageSize: 25 },
    );
    if (listQuery.assigneeId) {
      ctx.assertCanAccessPerson(listQuery.assigneeId, { selfOnlyForMember: true });
    }

    let leaves = await listLeaves(this.db);
    if (!ctx.isAdmin) {
      leaves =
        ctx.access === 'member'
          ? leaves.filter((row) => row.userId === ctx.selfId)
          : ctx.allowedPersonIds
            ? leaves.filter((row) => ctx.allowedPersonIds!.has(row.userId))
            : leaves;
    }

    if (listQuery.assigneeId) {
      leaves = leaves.filter((row) => row.userId === listQuery.assigneeId);
    }

    if (listQuery.q) {
      const needle = listQuery.q.toLowerCase();
      leaves = leaves.filter(
        (row) =>
          row.id.toLowerCase().includes(needle) ||
          row.userId.toLowerCase().includes(needle) ||
          row.leaveType.toLowerCase().includes(needle) ||
          (row.reason ?? '').toLowerCase().includes(needle) ||
          row.leaveDate.toLowerCase().includes(needle),
      );
    }

    const sortField = listQuery.sort || 'leaveDate';
    leaves = leaves.slice().sort((a, b) => compareByField(a, b, sortField, listQuery.dir));

    const pageResult = toListPageResult(leaves, listQuery);
    return {
      ok: true,
      ...pageResult,
      leaves: pageResult.items,
      result: pageResult.items,
      count: pageResult.total,
    };
  }

  @Roles('admin', 'lead')
  @Post('leaves')
  async createLeave(@Body() body: Omit<EmployeeLeave, 'id'> & { id?: string }, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    if (typeof body.userId !== 'string' || !body.userId.trim()) {
      throw new BadRequestException('userId is required');
    }
    if (typeof body.leaveDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.leaveDate.trim())) {
      throw new BadRequestException('leaveDate must be YYYY-MM-DD');
    }
    const leaveType = body.leaveType ? normalizeLeaveType(body.leaveType) : 'VACATION';
    if (!leaveType) {
      throw new BadRequestException(`leaveType must be one of ${LEAVE_TYPES.join(', ')}`);
    }
    // One row is one day: 1 = full day, 0.5 = half a day. Default a full day.
    const deductMd = body.deductMd === undefined || body.deductMd === null ? 1 : Number(body.deductMd);
    if (!Number.isFinite(deductMd) || deductMd < 0 || deductMd > 1) {
      throw new BadRequestException('deductMd must be between 0 and 1 (a day; 0.5 = half a day)');
    }
    ctx.assertCanAccessPerson(body.userId);
    const requestedId = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined;
    if (requestedId) {
      const existingLeave = await getLeave(this.db, requestedId);
      if (existingLeave) {
        ctx.assertCanAccessPerson(existingLeave.userId);
      }
    }
    const leave: EmployeeLeave = {
      id: requestedId ?? `leave-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: body.userId.trim(),
      leaveDate: body.leaveDate.trim(),
      leaveType,
      deductMd,
      reason: body.reason ? String(body.reason).slice(0, 500) : undefined,
    };
    const saved = await upsertLeave(this.db, leave);
    await this.db.audit(ctx.selfId, 'leave.upsert', saved.id, {
      userId: saved.userId,
      leaveDate: saved.leaveDate,
    });
    return { ok: true, leave: saved };
  }

  @Roles('admin', 'lead')
  @Delete('leaves/:id')
  async removeLeave(@Param('id') id: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    if (!ctx.isAdmin) {
      const target = await getLeave(this.db, id);
      if (target) {
        ctx.assertCanAccessPerson(target.userId);
      }
    }
    const ok = await deleteLeave(this.db, id);
    if (ok) {
      await this.db.audit(ctx.selfId, 'leave.delete', id, {});
    }
    return { ok };
  }

  @Roles('admin', 'lead')
  @Get('snapshots/preflight-check')
  async getPreflightCheck(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const [tickets, disputes, leaves] = await Promise.all([
      listWorkItems(this.db),
      listDisputes(this.db),
      listLeaves(this.db),
    ]);
    const scopedTickets = ctx.isAdmin ? tickets : tickets.filter((t) => ctx.canAccessTicket(t));
    const scopedDisputes =
      !ctx.isAdmin && ctx.allowedPersonIds
        ? disputes.filter((d) => ctx.allowedPersonIds!.has(d.requesterId))
        : disputes;
    const scopedLeaves =
      !ctx.isAdmin && ctx.allowedPersonIds
        ? leaves.filter((l) => ctx.allowedPersonIds!.has(l.userId))
        : leaves;
    const report = runPreflightChecklist(ctx.visiblePeople, scopedTickets, scopedDisputes, scopedLeaves, {
      leaveSync: await leaveSyncStatus(this.db),
    });
    return { ok: true, ...report };
  }
}
