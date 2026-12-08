import { Logger } from '@nestjs/common';
import { AppConfig } from '../config';
import { Db } from '../db/db.service';
import { TeamsOutboxService } from '../integrations/teams/teams-outbox.service';

const log = new Logger('OpsAlert');
const COOLDOWN_MS = 60 * 60 * 1000;
const lastSent = new Map<string, number>();

export function resetOpsAlertCooldownForTest(): void {
  lastSent.clear();
}

/**
 * Posts an operations alert to the Microsoft Teams webhook (env TEAMS_WEBHOOK_URL or the
 * Integrations page) and records it in the audit log. One alert per `key` per hour, so a
 * sync that fails every 15 minutes does not flood the channel. Never throws.
 * Enterprise P2 #13. Goes through the Teams outbox (P22-3): a Teams outage queues the alert
 * for retry instead of losing it.
 */
export async function sendOpsAlert(
  db: Db,
  config: AppConfig,
  alert: { key: string; title: string; detail: string },
  now = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<'sent' | 'queued' | 'cooldown' | 'disabled' | 'no-webhook' | 'failed'> {
  if (!config.opsAlerts) return 'disabled';
  const last = lastSent.get(alert.key);
  if (last !== undefined && now - last < COOLDOWN_MS) return 'cooldown';
  try {
    const outbox = new TeamsOutboxService(db, config, fetchImpl);
    const webhookUrl = await outbox.webhookUrl(null);
    await db.audit(null, 'ops.alert', alert.key, { title: alert.title, detail: alert.detail.slice(0, 500) });
    if (!webhookUrl) return 'no-webhook';
    lastSent.set(alert.key, now);
    const text = `**⚠️ ${alert.title}**\n\n${alert.detail.slice(0, 1500)}`;
    const outcome = await outbox.sendTeams(text, `ops.${alert.key}`.slice(0, 80));
    if (outcome.sent) return 'sent';
    log.warn(`Teams alert for ${alert.key}: ${outcome.error}`);
    return outcome.queued ? 'queued' : 'failed';
  } catch (error) {
    log.warn(`ops alert ${alert.key} failed: ${error instanceof Error ? error.message : error}`);
    return 'failed';
  }
}
