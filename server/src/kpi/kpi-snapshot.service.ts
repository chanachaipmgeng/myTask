import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  KpiPeriodType,
  buildPeriodSnapshots,
  parsePeriodKey,
  previousMonthKey,
  previousQuarterKey,
  shouldCapturePreviousQuarter,
} from '../../../shared/domain/kpi-snapshot';
import {
  FORMULA_VERSION,
  rubricFingerprint,
  scoreOptionsFromRubrics,
} from '../../../shared/domain/score-ledger';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../config';
import { listPeople } from '../data/people.repo';
import { upsertKpiSnapshots } from '../data/kpi-snapshots.repo';
import { deleteExpiredSessions } from '../data/sessions.repo';
import { listRubrics } from '../data/rubrics.repo';
import { listLeaves } from '../data/multi-team.repo';
import { getSettings } from '../data/settings.repo';
import { listWorkItems } from '../data/work-items.repo';
import { Db } from '../db/db.service';

/** Advisory lock keys: 7270xx migrate, 7271xx scheduled jobs, 7272xx triggers. */
export const SESSION_CLEANUP_LOCK = 727105;
export const KPI_SCHEDULED_CAPTURE_LOCK = 727106;

@Injectable()
export class KpiSnapshotService {
  private readonly log = new Logger(KpiSnapshotService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Daily 03:00 — purge expired sessions so sessions table stays bounded. */
  @Cron('0 3 * * *')
  async cleanupExpiredSessions(): Promise<void> {
    if (!jobsEnabled(this.config)) {
      return;
    }
    try {
      await this.db.withAdvisoryLock(SESSION_CLEANUP_LOCK, () => deleteExpiredSessions(this.db));
    } catch (error) {
      this.log.warn(`expired session cleanup failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  /** 1st of each month at 02:00 — capture previous month (and quarter when due). */
  @Cron('0 2 1 * *')
  async scheduledCapture(): Promise<void> {
    if (!jobsEnabled(this.config)) {
      return;
    }
    const asOf = todayInBangkok();
    try {
      // One worker captures; another one firing at the same minute skips quietly.
      await this.db.withAdvisoryLock(KPI_SCHEDULED_CAPTURE_LOCK, async () => {
        await this.capture('month', previousMonthKey(asOf), null);
        if (shouldCapturePreviousQuarter(asOf)) {
          await this.capture('quarter', previousQuarterKey(asOf), null);
        }
      });
    } catch (error) {
      this.log.warn(`scheduled KPI capture failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  async capture(
    periodType: KpiPeriodType,
    periodKey: string,
    capturedBy: string | null,
  ): Promise<{ ok: true; count: number; periodType: KpiPeriodType; periodKey: string }> {
    parsePeriodKey(periodType, periodKey);
    const outcome = await this.db.withAdvisoryLock(727102, async () => {
      const [people, tickets, settings, rubrics, leaves] = await Promise.all([
        listPeople(this.db, true),
        listWorkItems(this.db),
        getSettings(this.db),
        listRubrics(this.db),
        listLeaves(this.db),
      ]);
      // Same rubric set the live scorecard uses, so frozen numbers match what people saw.
      const rows = buildPeriodSnapshots(people, tickets, periodType, periodKey, settings.trackWeights, {
        options: { ...scoreOptionsFromRubrics(rubrics), leaves },
        formulaVersion: FORMULA_VERSION,
        rubricVersion: rubricFingerprint(rubrics),
      });
      const count = await upsertKpiSnapshots(this.db, rows, capturedBy);
      this.log.log(`captured ${count} KPI rows for ${periodType} ${periodKey}`);
      return { ok: true as const, count, periodType, periodKey };
    });
    if (!outcome.acquired) {
      throw new Error('KPI snapshot capture already running');
    }
    return outcome.result;
  }
}
