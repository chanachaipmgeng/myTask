import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { FORMULA_VERSION, rubricFingerprint, scoreOptionsFromRubrics } from '../../../shared/domain/score-ledger';
import { scorePerson } from '../../../shared/domain/scoring';
import { APP_CONFIG, AppConfig } from '../config';
import { getSettings } from '../data/settings.repo';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { listRubrics } from '../data/rubrics.repo';
import { listLeaves } from '../data/multi-team.repo';
import { getWorkItem, listWorkItemsForWorkspace } from '../data/work-items.repo';
import { joinQueryList } from '../common/list-query';

/** The score window: tickets closed in the last 180 days (same as the bootstrap and scores/people). */
const CLOSED_WINDOW_DAYS = 180;
import { ticketFromRow, WorkItemRow } from '../data/types';
import { Db } from '../db/db.service';
import { RetentionService } from '../privacy/retention.service';
import { ScoreLedgerService } from '../scoring/score-ledger.service';

interface ScoreRow {
  ticket_id: string;
  assignee_id: string;
  closed: boolean;
  total: string | null;
  score: unknown;
  formula_version: string;
  rubric_version: string;
  computed_at: Date | string;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function scoreDto(row: ScoreRow) {
  return {
    ticketId: row.ticket_id,
    assigneeId: row.assignee_id,
    closed: row.closed,
    total: row.total === null ? null : Number(row.total),
    score: row.score,
    formulaVersion: row.formula_version,
    rubricVersion: row.rubric_version,
    computedAt: iso(row.computed_at),
  };
}

/**
 * Enterprise P0 governance surface:
 *  - Score Ledger (server-authoritative scores, history, recompute)      #1
 *  - PDPA: score access log, self-service data export, retention         #3
 *  - Audit chain verification                                            #4
 */
@Controller('api')
export class GovernanceController {
  constructor(
    private readonly db: Db,
    private readonly scope: VisibilityScopeService,
    private readonly ledger: ScoreLedgerService,
    private readonly retention: RetentionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ---------- Score Ledger ----------

  @Get('scores/meta')
  async scoreMeta() {
    const [rubrics, stats] = await Promise.all([
      listRubrics(this.db),
      this.db.one<{ n: string; last: Date | string | null; stale: string }>(
        `SELECT count(*)::text AS n, max(computed_at) AS last,
                count(*) FILTER (WHERE formula_version <> $1)::text AS stale
           FROM ticket_scores`,
        [FORMULA_VERSION],
      ),
    ]);
    return {
      ok: true,
      formulaVersion: FORMULA_VERSION,
      rubricVersion: rubricFingerprint(rubrics),
      ticketCount: Number(stats?.n ?? 0),
      staleCount: Number(stats?.stale ?? 0),
      lastComputedAt: iso(stats?.last),
    };
  }

  /** Official ticket scores. Members see their own; leads see people in scope (logged). */
  @Get('scores/tickets')
  async ticketScores(@Query('personId') personIdRaw: string | undefined, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const personId = (personIdRaw ?? '').trim() || ctx.selfId;
    ctx.assertCanAccessPerson(personId, { selfOnlyForMember: true });
    const rows = await this.db.query<ScoreRow>(
      `SELECT ticket_id, assignee_id, closed, total::text AS total, score, formula_version, rubric_version, computed_at
         FROM ticket_scores WHERE assignee_id = $1 ORDER BY ticket_id`,
      [personId],
    );
    if (personId !== ctx.selfId) {
      await this.db.audit(ctx.selfId, 'privacy.score_view', personId, { source: 'scores/tickets', rows: rows.length });
    }
    return { ok: true, personId, rows: rows.map(scoreDto) };
  }

  /**
   * Official totals for every ticket the caller can see, so the web app can show ledger
   * numbers and flag drift. Viewing anyone other than yourself is logged once per load.
   */
  @Get('scores/totals')
  async scoreTotals(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const scopeIds =
      ctx.access === 'member'
        ? [ctx.selfId]
        : ctx.isAdmin || ctx.allowedPersonIds === null
          ? null
          : [...ctx.allowedPersonIds];
    const rows = await this.db.query<{
      ticket_id: string;
      assignee_id: string;
      total: string | null;
      formula_version: string;
      rubric_version: string;
    }>(
      `SELECT ticket_id, assignee_id, total::text AS total, formula_version, rubric_version
         FROM ticket_scores
        WHERE ($1::text[] IS NULL OR assignee_id = ANY($1::text[]))
        ORDER BY ticket_id`,
      [scopeIds],
    );
    const others = new Set(rows.map((r) => r.assignee_id).filter((id) => id && id !== ctx.selfId));
    if (others.size > 0) {
      await this.db.audit(ctx.selfId, 'privacy.score_view', null, {
        source: 'scores/totals',
        people: others.size,
        personIds: [...others],
        tickets: rows.length,
      });
    }
    return {
      ok: true,
      formulaVersion: FORMULA_VERSION,
      totals: rows.map((r) => ({
        ticketId: r.ticket_id,
        assigneeId: r.assignee_id,
        total: r.total === null ? null : Number(r.total),
        formulaVersion: r.formula_version,
        rubricVersion: r.rubric_version,
      })),
    };
  }

  /**
   * Person scores computed on the server over the same ticket window the web app loads
   * (closed in the last 180 days, open with activity in the last 365) but without the
   * browser's 2,500-ticket cap, using the same weights and rubric map.
   */
  @Get('scores/people')
  async peopleScores(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const people =
      ctx.access === 'member'
        ? ctx.allPeople.filter((p) => p.id === ctx.selfId)
        : ctx.visiblePeople;
    const [settings, rubrics, leaves] = await Promise.all([getSettings(this.db), listRubrics(this.db), listLeaves(this.db)]);
    const { tickets, truncated } = await listWorkItemsForWorkspace(this.db, {
      mode: this.config.openproject.teamStaging === 'rd' ? 'rd' : 'all',
      activePeopleIds: ctx.allPeople.map((p) => p.id),
      allowedAssigneeIds: people.map((p) => p.id),
      closedWithinDays: 180,
      openWithinDays: 365,
      maxRows: 10_000,
    });
    // Leave comes off each person's plan quota for the same period.
    const options = { ...scoreOptionsFromRubrics(rubrics), leaves };
    const rows = people.map((person) => ({
      personId: person.id,
      score: scorePerson(person, tickets, settings.trackWeights, options),
    }));
    const others = people.map((p) => p.id).filter((id) => id !== ctx.selfId);
    if (others.length > 0) {
      await this.db.audit(ctx.selfId, 'privacy.score_view', null, {
        source: 'scores/people',
        people: others.length,
        personIds: others,
      });
    }
    return {
      ok: true,
      formulaVersion: FORMULA_VERSION,
      rubricVersion: rubricFingerprint(rubrics),
      ticketCount: tickets.length,
      truncated,
      people: rows,
    };
  }

  /**
   * Closed tickets in the score window (last 180 days) for the people asked for, within the
   * caller's visibility. The SPA's bootstrap stops at 2,500 rows with open work first, so most
   * closed tickets never reach the browser; team charts read this instead.
   */
  @Get('cockpit/closed-tickets')
  async cockpitClosedTickets(@Req() req: AuthedRequest, @Query('assigneeIds') assigneeIdsRaw?: string | string[]) {
    const ctx = await this.scope.resolve(req.authUser);
    const requested = new Set(
      (joinQueryList(assigneeIdsRaw) ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );
    const people = requested.size > 0 ? ctx.visiblePeople.filter((p) => requested.has(p.id)) : ctx.visiblePeople;
    if (people.length === 0) {
      return { ok: true, closedWithinDays: CLOSED_WINDOW_DAYS, truncated: false, tickets: [] };
    }
    const settings = await getSettings(this.db);
    const inactiveProjectKeys = (settings.openprojectProjectCatalog ?? [])
      .filter((p) => p.active === false)
      .flatMap((p) => [p.name, p.identifier])
      .map((s) => (s ?? '').trim())
      .filter(Boolean);
    const { tickets, truncated } = await listWorkItemsForWorkspace(this.db, {
      mode: this.config.openproject.teamStaging === 'rd' ? 'rd' : 'all',
      activePeopleIds: ctx.allPeople.map((p) => p.id),
      allowedAssigneeIds: people.map((p) => p.id),
      inactiveProjectKeys,
      closedWithinDays: CLOSED_WINDOW_DAYS,
      closedOnly: true,
      excludeUnassigned: true,
      maxRows: 10_000,
    });
    // Safety net: team charts are per person.
    const ids = new Set(people.map((p) => p.id));
    return {
      ok: true,
      closedWithinDays: CLOSED_WINDOW_DAYS,
      truncated,
      tickets: tickets.filter((t) => t.closed && ids.has(t.assigneeId)),
    };
  }

  @Get('scores/history/:ticketId')
  async scoreHistory(@Param('ticketId') ticketId: string, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const ticket = await getWorkItem(this.db, ticketId);
    if (!ticket) {
      throw new NotFoundException('ticket not found');
    }
    ctx.assertCanAccessTicket(ticket);
    const rows = await this.db.query<{
      id: string;
      previous_total: string | null;
      total: string | null;
      formula_version: string;
      rubric_version: string;
      reason: string;
      recorded_at: Date | string;
    }>(
      `SELECT id::text, previous_total::text, total::text, formula_version, rubric_version, reason, recorded_at
         FROM ticket_score_history WHERE ticket_id = $1 ORDER BY id DESC LIMIT 200`,
      [ticketId],
    );
    if (ticket.assigneeId && ticket.assigneeId !== ctx.selfId) {
      await this.db.audit(ctx.selfId, 'privacy.score_view', ticket.assigneeId, {
        source: 'scores/history',
        ticketId,
      });
    }
    return {
      ok: true,
      ticketId,
      history: rows.map((r) => ({
        id: Number(r.id),
        previousTotal: r.previous_total === null ? null : Number(r.previous_total),
        total: r.total === null ? null : Number(r.total),
        formulaVersion: r.formula_version,
        rubricVersion: r.rubric_version,
        reason: r.reason,
        recordedAt: iso(r.recorded_at),
      })),
    };
  }

  @Roles('admin')
  @Post('scores/recompute')
  async recompute(@Req() req: AuthedRequest) {
    const result = await this.ledger.recompute('manual', req.authUser?.person.id ?? null);
    if (!result) {
      return { ok: false, message: 'กำลังคำนวณคะแนนอยู่ในอีกเครื่อง ลองใหม่อีกครั้งภายหลัง' };
    }
    return result;
  }

  // ---------- PDPA ----------

  /** Who has looked at a person's scores. Self or admin only. */
  @Get('privacy/access-log')
  async accessLog(@Query('personId') personIdRaw: string | undefined, @Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const personId = (personIdRaw ?? '').trim() || ctx.selfId;
    if (personId !== ctx.selfId && !ctx.isAdmin) {
      throw new ForbiddenException('ดูประวัติการเข้าถึงได้เฉพาะของตัวเอง');
    }
    const rows = await this.db.query<{
      at: Date | string;
      actor_id: string | null;
      actor_name: string | null;
      action: string;
      detail: unknown;
    }>(
      `SELECT a.at, a.actor_id, p.nickname AS actor_name, a.action, a.detail
         FROM audit_log a LEFT JOIN people p ON p.id = a.actor_id
        WHERE (a.target = $1 OR a.detail->'personIds' ? $1)
          AND a.action IN ('privacy.score_view', 'privacy.export')
        ORDER BY a.id DESC LIMIT 500`,
      [personId],
    );
    return {
      ok: true,
      personId,
      entries: rows.map((r) => ({
        at: iso(r.at),
        actorId: r.actor_id,
        actorName: r.actor_name ?? r.actor_id ?? 'ระบบ',
        action: r.action,
        detail: r.detail,
      })),
    };
  }

  /** Right of access: everything the system holds about the signed-in person, as JSON. */
  @Get('privacy/me/export')
  async exportMine(@Req() req: AuthedRequest) {
    const ctx = await this.scope.resolve(req.authUser);
    const id = ctx.selfId;
    const [person, tickets, scores, snapshots, disputes, leaves, actions] = await Promise.all([
      this.db.one('SELECT * FROM people WHERE id = $1', [id]),
      this.db.query<WorkItemRow>(
        'SELECT * FROM work_items WHERE assignee_id = $1 AND deleted_at IS NULL ORDER BY id',
        [id],
      ),
      this.db.query<ScoreRow>(
        `SELECT ticket_id, assignee_id, closed, total::text AS total, score, formula_version, rubric_version, computed_at
           FROM ticket_scores WHERE assignee_id = $1 ORDER BY ticket_id`,
        [id],
      ),
      this.db.query('SELECT * FROM kpi_snapshots WHERE person_id = $1 ORDER BY period_type, period_key', [id]),
      this.db.query('SELECT * FROM ticket_disputes WHERE requester_id = $1 ORDER BY created_at', [id]),
      this.db.query('SELECT * FROM employee_leaves WHERE user_id = $1 ORDER BY leave_date', [id]),
      this.db.query(
        'SELECT at, action, target, detail FROM audit_log WHERE actor_id = $1 ORDER BY id DESC LIMIT 2000',
        [id],
      ),
    ]);
    const safePerson = person ? { ...person } : null;
    if (safePerson) {
      delete (safePerson as Record<string, unknown>)['oidc_subject'];
    }
    await this.db.audit(id, 'privacy.export', id, { tickets: tickets.length });
    return {
      ok: true,
      exportedAt: new Date().toISOString(),
      formulaVersion: FORMULA_VERSION,
      person: safePerson,
      tickets: tickets.map(ticketFromRow),
      scores: scores.map(scoreDto),
      kpiSnapshots: snapshots,
      disputes,
      leaves,
      myActions: actions,
    };
  }

  /**
   * Retention policy as configured on the server (RETENTION_SCORE_HISTORY_DAYS), for any
   * signed-in role. Numbers only — 0 means the dataset is kept without automatic purge.
   */
  @Get('privacy/retention')
  retentionPolicy() {
    const days = this.config.privacy.retentionDays;
    return { ok: true, retentionDays: days.scoreHistory, auditDays: days.audit };
  }

  @Roles('admin')
  @Post('privacy/retention/run')
  async runRetention(@Req() req: AuthedRequest) {
    return this.retention.run(req.authUser?.person.id ?? null);
  }

  // ---------- Audit chain ----------

  @Roles('admin')
  @Get('governance/audit/verify')
  async verifyAudit() {
    const [problems, stats] = await Promise.all([
      this.db.query<{ id: string; problem: string }>(
        'SELECT id::text, problem FROM audit_log_verify() LIMIT 100',
      ),
      this.db.one<{ n: string; first: string | null; last: string | null }>(
        'SELECT count(*)::text AS n, min(id)::text AS first, max(id)::text AS last FROM audit_log',
      ),
    ]);
    return {
      ok: problems.length === 0,
      rows: Number(stats?.n ?? 0),
      firstId: stats?.first ? Number(stats.first) : null,
      lastId: stats?.last ? Number(stats.last) : null,
      problems: problems.map((p) => ({ id: Number(p.id), problem: p.problem })),
    };
  }
}
