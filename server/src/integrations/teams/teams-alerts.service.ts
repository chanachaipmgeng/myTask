import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { THAI_TIME } from '../../common/job-schedule';
import { CENTRAL_DESTINATION, groupByDestination, routeAlert, AlertRouteVia } from '../../../../shared/domain/alert-routing';
import { alertKindEnabled, AlertKindRules, collectAlerts, projectedActual } from '../../../../shared/domain/alerts';
import { Ticket } from '../../../../shared/domain/models';
import { formatMd } from '../../../../shared/domain/scoring';
import {
  AlertKind,
  bangkokClock,
  buildTeamsDigest,
  DigestItem,
  digestDue,
} from '../../../../shared/domain/teams-digest';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { loadAlertRouting } from '../../data/alert-routes.repo';
import { getConnection, getSettings } from '../../data/settings.repo';
import { AppSettings } from '../../data/types';
import { finishSyncRun, listWorkItems, startSyncRun } from '../../data/work-items.repo';
import { Db } from '../../db/db.service';
import { TeamsOutboxService } from './teams-outbox.service';

export const TEAMS_DIGEST_LOCK = 727110;

export interface AlertMessage {
  kind: AlertKind;
  ticketId: string;
  /** Full sentence, used by the dry-run preview. */
  text: string;
  destination: string;
  teamId: string | null;
  via: AlertRouteVia;
  channel: string;
  /** For the digest post. */
  detail: string;
  rank: number;
}

export interface AlertDestination {
  destination: string;
  teamId: string | null;
  channel: string;
  count: number;
}

export interface DestinationResult extends AlertDestination {
  sent: boolean;
  queued: boolean;
  skipped?: boolean;
  error?: string;
}

export interface CollectedAlerts {
  messages: AlertMessage[];
  destinations: AlertDestination[];
  centralChannel: string;
}

/**
 * Builds and sends Teams alert summaries (P22-3). Used by POST /api/integrations/teams/send and
 * by the daily per-team summary on the worker.
 */
@Injectable()
export class TeamsAlertsService {
  private readonly log = new Logger(TeamsAlertsService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: TeamsOutboxService,
  ) {}

  async centralChannel(override?: string): Promise<string> {
    const connection = await getConnection(this.db, 'teams');
    return (override || connection?.base_url || this.config.teams.defaultChannel || 'dev-alerts').trim();
  }

  async collect(tickets: readonly Ticket[], settings: AppSettings, kinds: AlertKindRules, centralChannel: string): Promise<CollectedAlerts> {
    const overrunLimit = settings.alertRules.overrunLimit;
    const overrunPct = Math.max(0, Math.round((overrunLimit - 1) * 100));
    const alerts = collectAlerts(tickets, overrunLimit).filter((a) => alertKindEnabled(a.kind, kinds));

    const { routing, teams } = await loadAlertRouting(this.db, settings.openprojectProjectCatalog ?? []);
    const teamById = new Map(teams.map((t) => [t.id, t]));
    const channelOf = (destination: string): string => {
      if (destination === CENTRAL_DESTINATION) return centralChannel;
      const team = teamById.get(destination);
      return team?.channel?.trim() || team?.name || destination;
    };

    const byId = new Map(tickets.map((t) => [t.id, t]));
    const messages: AlertMessage[] = alerts.map((alert) => {
      const ticket = byId.get(alert.ticketId);
      const route = routeAlert(ticket ?? { id: alert.ticketId }, routing);
      const channel = channelOf(route.destination);
      const title = (ticket?.title ?? '').trim();
      const titlePart = title ? `${title.length > 70 ? `${title.slice(0, 70)}…` : title} · ` : '';
      let text: string;
      let detail: string;
      let rank = 0;
      if (alert.kind === 'policy-breach') {
        text = `ช่อง ${channel}: เกินกำหนด Policy Date ใบ ${alert.ticketId} (Policy ${ticket?.policyDate ?? '—'}) และยังไม่มี Reply / ยังไม่ปิดงาน`;
        detail = `${titlePart}Policy ${ticket?.policyDate ?? '—'} ยังไม่มี Reply`;
        // Most recent breach first: older ones were already reported on earlier days.
        rank = -dayNumber(ticket?.policyDate);
      } else if (alert.kind === 'policy-alert') {
        text = `ช่อง ${channel}: ถึงวันเตือน Alert SLA ใบ ${alert.ticketId} (Alert ${ticket?.alertDate ?? '—'} · Policy ${ticket?.policyDate ?? '—'})`;
        detail = `${titlePart}Alert ${ticket?.alertDate ?? '—'} · Policy ${ticket?.policyDate ?? '—'}`;
        rank = dayNumber(ticket?.policyDate);
      } else if (alert.kind === 'deadline') {
        const left = ticket?.workingDaysLeft ?? 0;
        text = `ช่อง ${channel}: สัปดาห์ที่ commit ใกล้หมด ใบ ${alert.ticketId} เหลือ ${formatMd(left)} วันทำการและยังไม่ปิด`;
        detail = `${titlePart}${left < 0 ? `เกินกำหนด ${formatMd(Math.abs(left))} วันทำการ` : 'วันสุดท้ายของสัปดาห์ที่ commit'}`;
        // Just-due first; tickets months overdue sink to "…และอีก N ใบ".
        rank = -left;
      } else {
        const projected = ticket ? (projectedActual(ticket) ?? 0) : 0;
        const estimate = ticket?.estimateMd ?? 0;
        text = `ช่อง ${channel}: เวลาจริงมีแนวโน้มเกินประมาณการมากกว่า ${overrunPct}% ใบ ${alert.ticketId} คาดว่า ${formatMd(projected)} MD จาก estimate ${formatMd(estimate)} MD`;
        detail = `${titlePart}คาด ${formatMd(projected)} MD จาก estimate ${formatMd(estimate)} MD`;
        rank = estimate > 0 ? -(projected / estimate) : 0;
      }
      return { kind: alert.kind, ticketId: alert.ticketId, text, destination: route.destination, teamId: route.teamId, via: route.via, channel, detail, rank };
    });

    const groups = groupByDestination(messages);
    const destinations = [...groups.entries()].map(([destination, items]) => ({
      destination,
      teamId: destination === CENTRAL_DESTINATION ? null : destination,
      channel: channelOf(destination),
      count: items.length,
    }));
    return { messages, destinations, centralChannel };
  }

  /** The exact posts deliver() would send, for the dry-run preview. */
  previews(collected: CollectedAlerts, heading?: string): { destination: string; channel: string; text: string }[] {
    const groups = groupByDestination(collected.messages);
    return collected.destinations.map((dest) => ({
      destination: dest.destination,
      channel: dest.channel,
      text: this.digestText(dest, groups.get(dest.destination) ?? [], heading),
    }));
  }

  private digestText(dest: AlertDestination, messages: readonly AlertMessage[], heading?: string): string {
    const items: DigestItem[] = messages.map((m) => ({ kind: m.kind, ticketId: m.ticketId, detail: m.detail, rank: m.rank }));
    return buildTeamsDigest({ channel: dest.channel, items, heading, link: this.workListLink() });
  }

  /** Link for Teams readers; left out when APP_URL is a local address they could not open. */
  private workListLink(): string | undefined {
    try {
      const host = new URL(this.config.appUrl).hostname.toLowerCase();
      if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]' || /^127\./.test(host)) {
        return undefined;
      }
      return `${this.config.appUrl}/work/list`;
    } catch {
      return undefined;
    }
  }

  /**
   * One digest post per destination. skipCentralWhenOff: the daily job leaves the central channel
   * out when it has no webhook or is switched off, instead of reporting an error.
   */
  async deliver(
    collected: CollectedAlerts,
    opts: { actor: string | null; trigger: 'manual' | 'schedule'; heading?: string; skipCentralWhenOff?: boolean },
  ): Promise<{ runId: number; results: DestinationResult[]; sentCount: number; errors: string[] }> {
    const runId = await startSyncRun(this.db, { connection: 'teams', trigger: opts.trigger, startedBy: opts.actor, since: null });
    const groups = groupByDestination(collected.messages);
    const centralOff = opts.skipCentralWhenOff ? !(await this.centralEnabled()) : false;
    const results: DestinationResult[] = [];
    for (const dest of collected.destinations) {
      if (dest.destination === CENTRAL_DESTINATION && centralOff) {
        results.push({ ...dest, sent: false, queued: false, skipped: true });
        continue;
      }
      const text = this.digestText(dest, groups.get(dest.destination) ?? [], opts.heading);
      const outcome = await this.outbox.sendTeams(text, opts.trigger === 'schedule' ? 'teams.digest' : 'teams.alerts', opts.actor, {
        teamId: dest.teamId,
      });
      if (outcome.sent) {
        results.push({ ...dest, sent: true, queued: false });
      } else {
        const error = outcome.queued ? `ส่งไม่สำเร็จตอนนี้ (${outcome.error}) ระบบจะลองส่งใหม่อัตโนมัติ` : outcome.error;
        results.push({ ...dest, sent: false, queued: outcome.queued, error: `ช่อง ${dest.channel}: ${error}` });
      }
    }
    const sentCount = results.filter((r) => r.sent).reduce((sum, r) => sum + r.count, 0);
    const errors = results.filter((r) => !r.sent && !r.skipped).map((r) => r.error ?? '');
    await finishSyncRun(this.db, runId, {
      status: errors.length === 0 ? 'success' : 'failed',
      added: sentCount,
      updated: 0,
      unchanged: collected.messages.length - sentCount,
      errors,
    });
    await this.db.audit(opts.actor, opts.trigger === 'schedule' ? 'teams.digest' : 'teams.send', collected.centralChannel, {
      runId,
      count: collected.messages.length,
      sent: sentCount,
      destinations: results.map((r) => ({ destination: r.destination, count: r.count, sent: r.sent, skipped: r.skipped ?? false })),
    });
    return { runId, results, sentCount, errors };
  }

  /** Central webhook exists and its switch on /integrations is on (env TEAMS_WEBHOOK_URL is always on). */
  private async centralEnabled(): Promise<boolean> {
    if (this.config.teams.webhookUrl) return true;
    const connection = await getConnection(this.db, 'teams');
    return Boolean(connection?.enabled) && Boolean(await this.outbox.webhookUrl(null));
  }

  private async sentToday(date: string): Promise<boolean> {
    const rows = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM sync_runs
        WHERE connection = 'teams' AND trigger = 'schedule'
          AND (started_at AT TIME ZONE 'Asia/Bangkok')::date = $1::date`,
      [date],
    );
    return (rows[0]?.n ?? 0) > 0;
  }

  /** Hourly on the worker: send the daily per-team summary once it is due (P22-3 part 2). */
  @Cron('5 * * * *', THAI_TIME)
  async dailyDigestTick(): Promise<void> {
    if (!jobsEnabled(this.config)) return;
    try {
      const outcome = await this.db.withAdvisoryLock(TEAMS_DIGEST_LOCK, () => this.runDailyDigest(new Date()));
      if (outcome.acquired && outcome.result.status === 'sent') {
        const r = outcome.result;
        this.log.log(`Teams daily summary: ${r.sentCount}/${r.count} alerts in ${r.destinations} channel(s)`);
      }
    } catch (error) {
      this.log.warn(`Teams daily summary failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  async runDailyDigest(now: Date): Promise<
    | { status: 'not-due' }
    | { status: 'sent'; count: number; sentCount: number; destinations: number; runId: number; errors: string[] }
  > {
    const settings = await getSettings(this.db);
    const { date } = bangkokClock(now);
    if (!digestDue(settings.alertRules, now, await this.sentToday(date))) return { status: 'not-due' };
    const tickets = await listWorkItems(this.db);
    const collected = await this.collect(tickets, settings, settings.alertRules, await this.centralChannel());
    const delivered = await this.deliver(collected, {
      actor: null,
      trigger: 'schedule',
      heading: `สรุปประจำวัน ${date}`,
      skipCentralWhenOff: true,
    });
    return {
      status: 'sent',
      count: collected.messages.length,
      sentCount: delivered.sentCount,
      destinations: delivered.results.filter((r) => r.sent).length,
      runId: delivered.runId,
      errors: delivered.errors,
    };
  }
}

function dayNumber(iso: string | null | undefined): number {
  const t = iso ? Date.parse(String(iso).slice(0, 10)) : NaN;
  return Number.isFinite(t) ? Math.floor(t / 86_400_000) : 0;
}
