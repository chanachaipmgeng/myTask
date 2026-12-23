import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { THAI_TIME } from '../../common/job-schedule';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { decryptSecret } from '../../common/crypto';
import { connectionToken, getConnection } from '../../data/settings.repo';
import { Db } from '../../db/db.service';

/** Minutes to wait before attempt n+1 (index = attempts already made - 1). */
export const RETRY_BACKOFF_MIN = [1, 5, 15, 60, 360] as const;
export const MAX_ATTEMPTS = RETRY_BACKOFF_MIN.length + 1;

export type SendOutcome =
  | { sent: true; queued: false }
  | { sent: false; queued: true; error: string; messageId: number }
  | { sent: false; queued: false; error: string };

type Attempt = { ok: true } | { ok: false; retryable: boolean; error: string };

/** 5xx, 408, 429 and network failures are worth retrying; other 4xx mean the request itself is wrong. */
export function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

export function nextAttemptDelayMin(attemptsMade: number): number | null {
  return attemptsMade >= MAX_ATTEMPTS ? null : RETRY_BACKOFF_MIN[Math.max(0, attemptsMade - 1)]!;
}

/**
 * Teams delivery with an outbox (Enterprise P2 #17): send now; on a transient failure keep the
 * message and let the worker retry with backoff. After MAX_ATTEMPTS it is 'dead' and visible
 * to admins (GET /api/ops/outbox).
 */
@Injectable()
export class TeamsOutboxService {
  private readonly log = new Logger(TeamsOutboxService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    // Injected for tests; Nest leaves it undefined and the global fetch is used.
    @Optional() @Inject('OUTBOX_FETCH') private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async centralWebhookUrl(): Promise<string> {
    const connection = await getConnection(this.db, 'teams');
    return this.config.teams.webhookUrl || connectionToken(connection, this.config.tokenEncKey, this.config.tokenEncKeyPrev) || '';
  }

  /** The team's own webhook (P22-3), or '' when it has none or it cannot be decrypted. */
  private async teamWebhookUrl(teamId: string): Promise<string> {
    const rows = await this.db.query<{ teams_webhook_enc: string | null }>(
      'SELECT teams_webhook_enc FROM teams WHERE id = $1',
      [teamId],
    );
    const sealed = rows[0]?.teams_webhook_enc;
    if (!sealed) return '';
    try {
      return decryptSecret(sealed, this.config.tokenEncKey, this.config.tokenEncKeyPrev);
    } catch {
      this.log.warn(`Teams webhook of team ${teamId} cannot be decrypted; using the central webhook`);
      return '';
    }
  }

  /** Team webhook first, then the central one. */
  async webhookUrl(teamId?: string | null): Promise<string> {
    const team = teamId?.trim();
    return (team ? await this.teamWebhookUrl(team) : '') || (await this.centralWebhookUrl());
  }

  private async attempt(text: string, teamId?: string | null): Promise<Attempt> {
    const url = await this.webhookUrl(teamId);
    if (!url) return { ok: false, retryable: false, error: 'ยังไม่ได้ตั้งค่า Teams webhook' };
    try {
      const res = await (this.fetchImpl ?? fetch)(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return { ok: true };
      const body = (await res.text().catch(() => '')).slice(0, 160);
      return { ok: false, retryable: isRetryableStatus(res.status), error: `Teams webhook HTTP ${res.status}: ${body}` };
    } catch (error) {
      return { ok: false, retryable: true, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Sends now, or queues for retry when the failure is transient. With opts.teamId the team's own
   * webhook is used when it has one; the queued message keeps the team id (never the URL), so a
   * retry follows a webhook the admin changed in the meantime.
   */
  async sendTeams(
    text: string,
    source: string,
    actorId: string | null = null,
    opts: { teamId?: string | null } = {},
  ): Promise<SendOutcome> {
    const teamId = opts.teamId?.trim() || null;
    const result = await this.attempt(text, teamId);
    if (result.ok) return { sent: true, queued: false };
    if (!result.retryable) return { sent: false, queued: false, error: result.error };
    const rows = await this.db.query<{ id: string }>(
      `INSERT INTO outbound_messages (channel, source, payload, attempts, next_attempt_at, last_error, created_by)
       VALUES ('teams', $1, $2::jsonb, 1, now() + make_interval(mins => $3::int), $4, $5) RETURNING id`,
      [source, JSON.stringify(teamId ? { text, teamId } : { text }), nextAttemptDelayMin(1), result.error.slice(0, 500), actorId],
    );
    const messageId = Number(rows[0]!.id);
    await this.db.audit(actorId, 'outbox.queued', source, { messageId, error: result.error.slice(0, 200) });
    return { sent: false, queued: true, error: result.error, messageId };
  }

  /** Every minute on the worker: retry due messages. Row locks keep two workers apart. */
  @Cron('*/1 * * * *', THAI_TIME)
  async deliverDue(): Promise<{ sent: number; retried: number; dead: number }> {
    const stats = { sent: 0, retried: 0, dead: 0 };
    if (!jobsEnabled(this.config)) return stats;
    const due = await this.db.tx(async (tx) => {
      const rows = await tx.query<{ id: string; payload: { text: string; teamId?: string }; attempts: number; source: string }>(
        `SELECT id, payload, attempts, source FROM outbound_messages
          WHERE status = 'pending' AND next_attempt_at <= now()
          ORDER BY next_attempt_at LIMIT 20 FOR UPDATE SKIP LOCKED`,
      );
      // Push them out of the due window while this worker handles them.
      if (rows.length) {
        await tx.query(
          `UPDATE outbound_messages SET next_attempt_at = now() + interval '5 minutes' WHERE id = ANY($1::bigint[])`,
          [rows.map((r) => r.id)],
        );
      }
      return rows;
    });
    for (const row of due) {
      const attempts = row.attempts + 1;
      const result = await this.attempt(row.payload.text, row.payload.teamId);
      if (result.ok) {
        await this.db.query(
          `UPDATE outbound_messages SET status = 'sent', attempts = $2, sent_at = now(), last_error = NULL WHERE id = $1`,
          [row.id, attempts],
        );
        stats.sent += 1;
        continue;
      }
      const delay = result.retryable ? nextAttemptDelayMin(attempts) : null;
      if (delay === null) {
        await this.db.query(
          `UPDATE outbound_messages SET status = 'dead', attempts = $2, last_error = $3 WHERE id = $1`,
          [row.id, attempts, result.error.slice(0, 500)],
        );
        await this.db.audit(null, 'outbox.dead', row.source, { messageId: Number(row.id), attempts, error: result.error.slice(0, 200) });
        this.log.warn(`Teams message #${row.id} gave up after ${attempts} attempts: ${result.error}`);
        stats.dead += 1;
      } else {
        await this.db.query(
          `UPDATE outbound_messages SET attempts = $2, last_error = $3,
                  next_attempt_at = now() + make_interval(mins => $4::int) WHERE id = $1`,
          [row.id, attempts, result.error.slice(0, 500), delay],
        );
        stats.retried += 1;
      }
    }
    return stats;
  }

  async list(status: 'pending' | 'sent' | 'dead' | 'open') {
    const where = status === 'open' ? `status IN ('pending', 'dead')` : `status = $1`;
    const rows = await this.db.query<{
      id: string; source: string; status: string; attempts: number; next_attempt_at: Date; last_error: string | null;
      created_at: Date; sent_at: Date | null; payload: { text: string; teamId?: string };
    }>(
      `SELECT id, source, status, attempts, next_attempt_at, last_error, created_at, sent_at, payload
         FROM outbound_messages WHERE ${where} ORDER BY id DESC LIMIT 200`,
      status === 'open' ? [] : [status],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      source: r.source,
      status: r.status,
      attempts: r.attempts,
      nextAttemptAt: new Date(r.next_attempt_at).toISOString(),
      lastError: r.last_error,
      createdAt: new Date(r.created_at).toISOString(),
      sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
      preview: (r.payload?.text ?? '').slice(0, 200),
      teamId: r.payload?.teamId ?? null,
    }));
  }

  /** Counts for the admin screen: what is waiting, what gave up, and what went out in the last day. */
  async summary(): Promise<{ pending: number; dead: number; sentLast24h: number; oldestPendingAt: string | null }> {
    const rows = await this.db.query<{ pending: string; dead: string; sent: string; oldest: Date | null }>(
      `SELECT count(*) FILTER (WHERE status = 'pending') AS pending,
              count(*) FILTER (WHERE status = 'dead') AS dead,
              count(*) FILTER (WHERE status = 'sent' AND sent_at > now() - interval '24 hours') AS sent,
              min(created_at) FILTER (WHERE status = 'pending') AS oldest
         FROM outbound_messages`,
    );
    const r = rows[0];
    return {
      pending: Number(r?.pending ?? 0),
      dead: Number(r?.dead ?? 0),
      sentLast24h: Number(r?.sent ?? 0),
      oldestPendingAt: r?.oldest ? new Date(r.oldest).toISOString() : null,
    };
  }

  /** After a Teams outage: queue every dead message again (at most 500 at a time). */
  async retryDead(actorId: string | null): Promise<number> {
    const rows = await this.db.query<{ id: string }>(
      `UPDATE outbound_messages SET status = 'pending', attempts = 0, next_attempt_at = now()
        WHERE id IN (SELECT id FROM outbound_messages WHERE status = 'dead' ORDER BY id LIMIT 500)
        RETURNING id`,
    );
    if (rows.length) await this.db.audit(actorId, 'outbox.retry', 'teams', { count: rows.length, all: true });
    return rows.length;
  }

  /** Puts a dead (or pending) message back in the queue for an immediate retry. */
  async retry(id: number, actorId: string | null): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `UPDATE outbound_messages SET status = 'pending', attempts = 0, next_attempt_at = now()
        WHERE id = $1 AND status IN ('dead', 'pending') RETURNING id`,
      [id],
    );
    if (rows.length) await this.db.audit(actorId, 'outbox.retry', 'teams', { messageId: id });
    return rows.length > 0;
  }
}
