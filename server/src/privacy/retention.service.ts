import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APP_CONFIG, AppConfig } from '../config';
import { Db } from '../db/db.service';

export interface RetentionRunResult {
  ok: true;
  audit: number;
  scoreHistory: number;
  syncRuns: number;
  feedback: number;
  skipped: string[];
}

/**
 * Deletes personal/operational data older than its retention period (PDPA, Enterprise P0 #3).
 * audit_log goes through audit_log_purge_before(), which refuses to keep less than 365 days
 * and records the purge in the chain itself.
 */
@Injectable()
export class RetentionService {
  private readonly log = new Logger(RetentionService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Daily 04:15 Asia/Bangkok-ish (server time). */
  @Cron('15 4 * * *')
  async scheduledRun(): Promise<void> {
    try {
      const outcome = await this.db.withAdvisoryLock(727104, () => this.run(null));
      if (outcome.acquired) {
        const r = outcome.result;
        if (r.audit + r.scoreHistory + r.syncRuns + r.feedback > 0) {
          this.log.log(
            `retention purge: audit ${r.audit}, score history ${r.scoreHistory}, sync runs ${r.syncRuns}, feedback ${r.feedback}`,
          );
        }
      }
    } catch (error) {
      this.log.warn(`retention purge failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  async run(actorId: string | null): Promise<RetentionRunResult> {
    const days = this.config.privacy.retentionDays;
    const skipped: string[] = [];
    let audit = 0;
    let scoreHistory = 0;
    let syncRuns = 0;
    let feedback = 0;

    if (days.audit >= 365) {
      const row = await this.db.one<{ n: number }>(
        `SELECT audit_log_purge_before(now() - make_interval(days => $1::int), $2) AS n`,
        [days.audit, actorId],
      );
      audit = Number(row?.n ?? 0);
    } else {
      skipped.push(days.audit === 0 ? 'audit (disabled)' : 'audit (minimum is 365 days)');
    }

    if (days.scoreHistory > 0) {
      scoreHistory = await this.db.tx(async (tx) => {
        await tx.query(`SELECT set_config('app.retention_purge', 'on', true)`);
        const rows = await tx.query<{ id: string }>(
          `DELETE FROM ticket_score_history
            WHERE recorded_at < now() - make_interval(days => $1::int)
           RETURNING id`,
          [days.scoreHistory],
        );
        return rows.length;
      });
    } else {
      skipped.push('scoreHistory (disabled)');
    }

    if (days.syncRuns > 0) {
      const rows = await this.db.query<{ id: string }>(
        `DELETE FROM sync_runs
          WHERE started_at < now() - make_interval(days => $1::int) AND status <> 'running'
         RETURNING id`,
        [days.syncRuns],
      );
      syncRuns = rows.length;
    } else {
      skipped.push('syncRuns (disabled)');
    }

    if (days.feedback > 0) {
      const rows = await this.db.query<{ id: string }>(
        `DELETE FROM user_feedback
          WHERE created_at < now() - make_interval(days => $1::int) AND status = 'closed'
         RETURNING id`,
        [days.feedback],
      );
      feedback = rows.length;
    } else {
      skipped.push('feedback (disabled)');
    }

    if (scoreHistory + syncRuns + feedback > 0 || actorId) {
      await this.db.audit(actorId, 'privacy.retention_run', null, {
        retentionDays: days,
        deleted: { audit, scoreHistory, syncRuns, feedback },
      });
    }
    return { ok: true, audit, scoreHistory, syncRuns, feedback, skipped };
  }
}
