import { BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import { CENTRAL_DESTINATION, groupByDestination, routeAlert } from '../../../shared/domain/alert-routing';
import { collectAlerts, projectedActual } from '../../../shared/domain/alerts';
import { formatMd } from '../../../shared/domain/scoring';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { validateExternalUrl } from '../common/security';
import { APP_CONFIG, AppConfig } from '../config';
import {
  listProjectAlertRoutes,
  listTeamAlertTargets,
  loadAlertRouting,
  setProjectAlertRoute,
  setTeamAlertTarget,
} from '../data/alert-routes.repo';
import { getConnection, getSettings, upsertConnection } from '../data/settings.repo';
import { finishSyncRun, listSyncRuns, listWorkItems, startSyncRun } from '../data/work-items.repo';
import { Db } from '../db/db.service';
import { TeamsOutboxService } from '../integrations/teams/teams-outbox.service';

@Controller('api')
export class TeamsIntegrationController {
  constructor(
    private readonly db: Db,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: TeamsOutboxService,
  ) {}

  @Get('integrations/teams')
  @Roles('admin', 'lead')
  async getTeams() {
    const [connection, runs] = await Promise.all([
      getConnection(this.db, 'teams'),
      listSyncRuns(this.db, 'teams', 10),
    ]);
    const channel = connection?.base_url || this.config.teams.defaultChannel || 'dev-alerts';
    const hasWebhook = Boolean(this.config.teams.webhookUrl || connection?.token_enc);
    const enabled = Boolean(this.config.teams.webhookUrl || connection?.enabled);
    return {
      configured: hasWebhook,
      enabled,
      channel,
      hasWebhook,
      source: this.config.teams.webhookUrl ? 'env' : connection?.token_enc ? 'db' : 'none',
      lastRuns: runs,
    };
  }

  @Put('integrations/teams')
  @Roles('admin')
  async putTeams(
    @Body()
    body: {
      channel?: string;
      webhookUrl?: string;
      enabled?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    const existing = await getConnection(this.db, 'teams');
    const channel =
      (body.channel ?? existing?.base_url ?? this.config.teams.defaultChannel).trim() || 'dev-alerts';
    const cleanWebhookUrl =
      body.webhookUrl === undefined
        ? null
        : validateExternalUrl(body.webhookUrl, {
            production: this.config.production,
            allowedHosts: this.config.allowedIntegrationHosts,
            allowEmpty: true,
          });
    await upsertConnection(this.db, {
      id: 'teams',
      baseUrl: channel,
      token: cleanWebhookUrl,
      enabled: body.enabled ?? existing?.enabled ?? true,
      updatedBy: req.authUser?.person.id ?? null,
      encKey: this.config.tokenEncKey,
    });
    await this.db.audit(req.authUser?.person.id ?? null, 'teams.config', 'teams', {
      channel,
      enabled: body.enabled ?? existing?.enabled ?? true,
    });
    return this.getTeams();
  }

  @Post('integrations/teams/send')
  @Roles('admin', 'lead')
  async sendTeams(
    @Body()
    body: {
      channel?: string;
      deadline?: boolean;
      overrun?: boolean;
      policySla?: boolean;
      dryRun?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const [settings, connection, rawTickets] = await Promise.all([
      getSettings(this.db),
      getConnection(this.db, 'teams'),
      listWorkItems(this.db),
    ]);
    const tickets = ctx.isAdmin ? rawTickets : rawTickets.filter((t) => ctx.canAccessTicket(t));
    const centralChannel = (
      body.channel ||
      connection?.base_url ||
      this.config.teams.defaultChannel ||
      'dev-alerts'
    ).trim();
    const includeDeadline = body.deadline ?? true;
    const includePolicySla = body.policySla ?? includeDeadline;
    const includeOverrun = body.overrun ?? true;
    const overrunPct = Math.max(0, Math.round((settings.alertRules.overrunLimit - 1) * 100));
    const alerts = collectAlerts(tickets, settings.alertRules.overrunLimit).filter((alert) => {
      if (alert.kind === 'policy-alert' || alert.kind === 'policy-breach') {
        return includePolicySla;
      }
      if (alert.kind === 'deadline') {
        return includeDeadline;
      }
      return includeOverrun;
    });

    // P22-3: each alert goes to its team's own webhook, or the central one.
    const { routing, teams: teamTargets } = await loadAlertRouting(this.db, settings.openprojectProjectCatalog ?? []);
    const teamById = new Map(teamTargets.map((t) => [t.id, t]));
    const channelOf = (destination: string): string => {
      if (destination === CENTRAL_DESTINATION) return centralChannel;
      const team = teamById.get(destination);
      return team?.channel?.trim() || team?.name || destination;
    };

    const byId = new Map(tickets.map((t) => [t.id, t]));
    const messages = alerts.map((alert) => {
      const ticket = byId.get(alert.ticketId);
      const route = routeAlert(ticket ?? { id: alert.ticketId }, routing);
      const channel = channelOf(route.destination);
      let text: string;
      if (alert.kind === 'policy-breach') {
        text = `ช่อง ${channel}: เกินกำหนด Policy Date ใบ ${alert.ticketId} (Policy ${ticket?.policyDate ?? '—'}) และยังไม่มี Reply / ยังไม่ปิดงาน`;
      } else if (alert.kind === 'policy-alert') {
        text = `ช่อง ${channel}: ถึงวันเตือน Alert SLA ใบ ${alert.ticketId} (Alert ${ticket?.alertDate ?? '—'} · Policy ${ticket?.policyDate ?? '—'})`;
      } else if (alert.kind === 'deadline') {
        text = `ช่อง ${channel}: สัปดาห์ที่ commit ใกล้หมด ใบ ${alert.ticketId} เหลือ ${formatMd(ticket?.workingDaysLeft ?? 0)} วันทำการและยังไม่ปิด`;
      } else {
        text = `ช่อง ${channel}: actual มีแนวโน้มเกิน estimate มากกว่า ${overrunPct}% ใบ ${alert.ticketId} คาดว่า ${formatMd(ticket ? (projectedActual(ticket) ?? 0) : 0)} MD จาก estimate ${formatMd(ticket?.estimateMd ?? 0)} MD`;
      }
      return {
        kind: alert.kind,
        ticketId: alert.ticketId,
        text,
        destination: route.destination,
        teamId: route.teamId,
        via: route.via,
        channel,
      };
    });
    const groups = groupByDestination(messages);
    const destinations = [...groups.entries()].map(([destination, items]) => ({
      destination,
      teamId: destination === CENTRAL_DESTINATION ? null : destination,
      channel: channelOf(destination),
      count: items.length,
    }));

    if (body.dryRun) {
      return {
        ok: true,
        sent: false,
        count: messages.length,
        messages,
        destinations,
      };
    }

    const hasCentral = Boolean(await this.outbox.webhookUrl(null));
    if (!hasCentral && routing.teamsWithWebhook.size === 0) {
      return {
        ok: false,
        sent: false,
        message: 'ยังไม่ได้ตั้งค่า TEAMS_WEBHOOK_URL ใน .env หรือหน้า Integrations',
        messages,
        destinations,
      };
    }

    const actor = req.authUser?.person.id ?? null;
    const runId = await startSyncRun(this.db, {
      connection: 'teams',
      trigger: 'manual',
      startedBy: actor,
      since: null,
    });

    if (messages.length === 0) {
      await finishSyncRun(this.db, runId, {
        status: 'success',
        added: 0,
        updated: 0,
        unchanged: 0,
        errors: [],
      });
      return { ok: true, sent: true, count: 0, messages: [], destinations: [] };
    }

    // One summary per destination. Outbox (P2 #17): a transient failure is queued and retried.
    const results: {
      destination: string;
      teamId: string | null;
      channel: string;
      count: number;
      sent: boolean;
      queued: boolean;
      error?: string;
    }[] = [];
    for (const dest of destinations) {
      const items = groups.get(dest.destination) ?? [];
      const summaryText = [
        `**Man-day Scorecard Alerts · ช่อง ${dest.channel}** (${items.length} รายการ)`,
        ...items.map((item) => `- **${item.ticketId}**: ${item.text}`),
      ].join('\n');
      const outcome = await this.outbox.sendTeams(summaryText, 'teams.alerts', actor, { teamId: dest.teamId });
      if (outcome.sent) {
        results.push({ ...dest, sent: true, queued: false });
      } else {
        const error = outcome.queued
          ? `ส่งไม่สำเร็จตอนนี้ (${outcome.error}) ระบบจะลองส่งใหม่อัตโนมัติ`
          : outcome.error;
        results.push({ ...dest, sent: false, queued: outcome.queued, error: `ช่อง ${dest.channel}: ${error}` });
      }
    }

    const sentCount = results.filter((r) => r.sent).reduce((sum, r) => sum + r.count, 0);
    const errors = results.filter((r) => !r.sent).map((r) => r.error ?? '');
    const allSent = errors.length === 0;
    await finishSyncRun(this.db, runId, {
      status: allSent ? 'success' : 'failed',
      added: sentCount,
      updated: 0,
      unchanged: messages.length - sentCount,
      errors,
    });
    await this.db.audit(actor, 'teams.send', centralChannel, {
      runId,
      count: messages.length,
      sent: sentCount,
      destinations: results.map((r) => ({ destination: r.destination, count: r.count, sent: r.sent })),
    });
    return {
      ok: allSent,
      sent: sentCount > 0,
      queued: results.some((r) => r.queued),
      count: messages.length,
      ...(allSent ? {} : { message: errors.join(' · ') }),
      messages,
      destinations: results,
    };
  }

  /** P22-3: team webhooks (whether one is set, never the URL) and project → team routes. */
  @Get('integrations/teams/routes')
  @Roles('admin', 'lead')
  async getRoutes() {
    const [teams, routes, settings, connection] = await Promise.all([
      listTeamAlertTargets(this.db),
      listProjectAlertRoutes(this.db),
      getSettings(this.db),
      getConnection(this.db, 'teams'),
    ]);
    const catalog = settings.openprojectProjectCatalog ?? [];
    const projectById = new Map(catalog.map((p) => [p.id, p]));
    return {
      centralChannel: connection?.base_url || this.config.teams.defaultChannel || 'dev-alerts',
      hasCentralWebhook: Boolean(await this.outbox.webhookUrl(null)),
      teams,
      routes: routes.map((r) => ({
        ...r,
        projectName: projectById.get(r.projectId)?.name ?? '',
        projectIdentifier: projectById.get(r.projectId)?.identifier ?? '',
      })),
      projects: catalog.map((p) => ({
        id: p.id,
        identifier: p.identifier,
        name: p.name,
        active: p.active !== false,
        assignedTeamIds: p.assignedTeamIds ?? [],
      })),
    };
  }

  @Put('integrations/teams/routes/team/:teamId')
  @Roles('admin')
  async putTeamTarget(
    @Param('teamId') teamId: string,
    @Body() body: { webhookUrl?: string | null; channel?: string | null; clearWebhook?: boolean },
    @Req() req: AuthedRequest,
  ) {
    let webhookUrl: string | null | undefined;
    if (body.clearWebhook) {
      webhookUrl = null;
    } else if (typeof body.webhookUrl === 'string' && body.webhookUrl.trim()) {
      webhookUrl = validateExternalUrl(body.webhookUrl, {
        production: this.config.production,
        allowedHosts: this.config.allowedIntegrationHosts,
      });
    }
    const channel = body.channel === undefined ? undefined : String(body.channel ?? '').slice(0, 120);
    const found = await setTeamAlertTarget(this.db, teamId, { webhookUrl, channel }, this.config.tokenEncKey);
    if (!found) throw new NotFoundException('ไม่พบทีมนี้');
    await this.db.audit(req.authUser?.person.id ?? null, 'teams.team_webhook', teamId, {
      channel: channel ?? '(unchanged)',
      webhook: webhookUrl === undefined ? 'kept' : webhookUrl === null ? 'cleared' : 'set',
    });
    return this.getRoutes();
  }

  @Put('integrations/teams/routes/project/:projectId')
  @Roles('admin')
  async putProjectRoute(
    @Param('projectId') rawProjectId: string,
    @Body() body: { teamId?: string | null },
    @Req() req: AuthedRequest,
  ) {
    const projectId = Number(rawProjectId);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      throw new BadRequestException('รหัสโปรเจกต์ไม่ถูกต้อง');
    }
    const teamId = body.teamId?.trim() || null;
    if (teamId) {
      const teams = await listTeamAlertTargets(this.db);
      if (!teams.some((t) => t.id === teamId)) throw new BadRequestException('ไม่พบทีมนี้');
    }
    const actor = req.authUser?.person.id ?? null;
    await setProjectAlertRoute(this.db, projectId, teamId, actor);
    await this.db.audit(actor, 'teams.project_route', String(projectId), { teamId });
    return this.getRoutes();
  }
}
