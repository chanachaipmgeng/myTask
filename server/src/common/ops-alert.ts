import { Logger } from '@nestjs/common';
import { AppConfig } from '../config';
import { connectionToken, getConnection } from '../data/settings.repo';
import { Db } from '../db/db.service';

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
 * Enterprise P2 #13.
 */
export async function sendOpsAlert(
  db: Db,
  config: AppConfig,
  alert: { key: string; title: string; detail: string },
  now = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<'sent' | 'cooldown' | 'disabled' | 'no-webhook' | 'failed'> {
  if (!config.opsAlerts) return 'disabled';
  const last = lastSent.get(alert.key);
  if (last !== undefined && now - last < COOLDOWN_MS) return 'cooldown';
  try {
    const connection = await getConnection(db, 'teams');
    const webhookUrl =
      config.teams.webhookUrl || connectionToken(connection, config.tokenEncKey, config.tokenEncKeyPrev);
    await db.audit(null, 'ops.alert', alert.key, { title: alert.title, detail: alert.detail.slice(0, 500) });
    if (!webhookUrl) return 'no-webhook';
    lastSent.set(alert.key, now);
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `**⚠️ ${alert.title}**\n\n${alert.detail.slice(0, 1500)}` }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      log.warn(`Teams alert HTTP ${res.status} for ${alert.key}`);
      return 'failed';
    }
    return 'sent';
  } catch (error) {
    log.warn(`ops alert ${alert.key} failed: ${error instanceof Error ? error.message : error}`);
    return 'failed';
  }
}
