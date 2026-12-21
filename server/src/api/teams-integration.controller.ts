import { BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import { AuthedRequest, Roles } from '../auth/auth.guard';
import { VisibilityScopeService } from '../auth/visibility-scope.service';
import { validateExternalUrl } from '../common/security';
import { APP_CONFIG, AppConfig } from '../config';
import {
  listProjectAlertRoutes,
  listTeamAlertTargets,
  setProjectAlertRoute,
  setTeamAlertTarget,
} from '../data/alert-routes.repo';
import { getConnection, getSettings, upsertConnection } from '../data/settings.repo';
import { listSyncRuns, listWorkItems } from '../data/work-items.repo';
import { Db } from '../db/db.service';
import { readTeamsStatus } from '../integrations/connection-status';
import { TeamsAlertsService } from '../integrations/teams/teams-alerts.service';
import { TeamsOutboxService } from '../integrations/teams/teams-outbox.service';

@Controller('api')
export class TeamsIntegrationController {
  constructor(
    private readonly db: Db,
    private readonly scope: VisibilityScopeService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: TeamsOutboxService,
    private readonly alerts: TeamsAlertsService,
  ) {}

  @Get('integrations/teams')
  @Roles('admin', 'lead')
  async getTeams() {
    const [status, runs] = await Promise.all([
      readTeamsStatus(this.db, this.config),
      listSyncRuns(this.db, 'teams', 10),
    ]);
    const connection = status.connection;
    const channel = connection?.base_url || this.config.teams.defaultChannel || 'dev-alerts';
    return {
      configured: status.configured,
      enabled: status.enabled,
      channel,
      hasWebhook: status.hasSecret,
      webhookUnreadable: status.secretUnreadable,
      source: this.config.teams.webhookUrl ? 'env' : status.hasSecret ? 'db' : 'none',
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
      /** Legacy: sets both policy switches. */
      policySla?: boolean;
      policyAlert?: boolean;
      policyBreach?: boolean;
      dryRun?: boolean;
    },
    @Req() req: AuthedRequest,
  ) {
    const ctx = await this.scope.resolve(req.authUser);
    const [settings, rawTickets] = await Promise.all([getSettings(this.db), listWorkItems(this.db)]);
    const tickets = ctx.isAdmin ? rawTickets : rawTickets.filter((t) => ctx.canAccessTicket(t));
    const rules = settings.alertRules;
    const kinds = {
      deadline: body.deadline ?? rules.deadline,
      overrun: body.overrun ?? rules.overrun,
      policyAlert: body.policyAlert ?? body.policySla ?? rules.policyAlert,
      policyBreach: body.policyBreach ?? body.policySla ?? rules.policyBreach,
    };
    const collected = await this.alerts.collect(tickets, settings, kinds, await this.alerts.centralChannel(body.channel));
    const messages = collected.messages.map(({ detail: _d, rank: _r, ...m }) => m);

    if (body.dryRun) {
      return {
        ok: true,
        sent: false,
        count: messages.length,
        messages,
        destinations: collected.destinations,
        previews: this.alerts.previews(collected),
      };
    }

    const teamsWithWebhook = collected.destinations.some((d) => d.teamId !== null);
    if (!(await this.outbox.webhookUrl(null)) && !teamsWithWebhook) {
      return {
        ok: false,
        sent: false,
        message: 'ยังไม่ได้ตั้งค่า TEAMS_WEBHOOK_URL ใน .env หรือหน้า Integrations',
        messages,
        destinations: collected.destinations,
      };
    }
    if (messages.length === 0) {
      const { runId } = await this.alerts.deliver(collected, { actor: req.authUser?.person.id ?? null, trigger: 'manual' });
      return { ok: true, sent: true, count: 0, runId, messages: [], destinations: [] };
    }

    const delivered = await this.alerts.deliver(collected, { actor: req.authUser?.person.id ?? null, trigger: 'manual' });
    const allSent = delivered.errors.length === 0;
    return {
      ok: allSent,
      sent: delivered.sentCount > 0,
      queued: delivered.results.some((r) => r.queued),
      count: messages.length,
      ...(allSent ? {} : { message: delivered.errors.join(' · ') }),
      messages,
      destinations: delivered.results,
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
