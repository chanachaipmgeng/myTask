import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { THAI_TIME } from '../common/job-schedule';
import {
  KpiPeriodType,
  buildPeriodSnapshots,
  parsePeriodKey,
  periodBounds,
  previousMonthKey,
  previousQuarterKey,
  shouldCapturePreviousQuarter,
  ticketsClosedInPeriod,
} from '../../../shared/domain/kpi-snapshot';
import {
  FORMULA_VERSION,
  rubricFingerprint,
  scoreOptionsFromRubrics,
} from '../../../shared/domain/score-ledger';
import { PreflightReport, runPreflightChecklist } from '../../../shared/domain/multi-team';
import { SyncHygieneStats, syncHygieneStats } from '../../../shared/domain/sync-hygiene';
import { publicHolidays } from '../../../shared/domain/work-calendar';
import { todayInBangkok } from '../../../shared/domain/workflow';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../config';
import { listPeople } from '../data/people.repo';
import {
  KpiPeriodLock,
  deleteKpiSnapshots,
  getKpiPeriodLock,
  listKpiSnapshots,
  upsertKpiSnapshots,
} from '../data/kpi-snapshots.repo';
import { deleteExpiredSessions } from '../data/sessions.repo';
import { listRubrics } from '../data/rubrics.repo';
import { leaveSyncStatus } from '../data/data-sources.repo';
import { listDisputes, listLeaves } from '../data/multi-team.repo';
import { getSettings } from '../data/settings.repo';
import { listWorkItems } from '../data/work-items.repo';
import { Db } from '../db/db.service';

/** Advisory lock keys: 7270xx migrate, 7271xx scheduled jobs, 7272xx triggers. */
export const SESSION_CLEANUP_LOCK = 727105;
export const KPI_SCHEDULED_CAPTURE_LOCK = 727106;

export type KpiCaptureResult =
  | { ok: true; count: number; periodType: KpiPeriodType; periodKey: string }
  | { ok: false; locked: true; message: string; lock: KpiPeriodLock };

@Injectable()
export class KpiSnapshotService {
  private readonly log = new Logger(KpiSnapshotService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Daily 03:00 Thai time — purge expired sessions so sessions table stays bounded. */
  @Cron('0 3 * * *', THAI_TIME)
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

  /** 1st of each month at 02:00 Thai time — capture previous month (and quarter when due), unless already locked. */
  @Cron('0 2 1 * *', THAI_TIME)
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

  /** Everything a freeze scores. The preflight reads the same, so it shows what would be frozen. */
  private async loadScoringInputs() {
    const [people, tickets, settings, rubrics, leaves] = await Promise.all([
      listPeople(this.db, true),
      listWorkItems(this.db),
      getSettings(this.db),
      listRubrics(this.db),
      listLeaves(this.db),
    ]);
    // Same rubric set the live scorecard uses, so frozen numbers match what people saw.
    const options = { ...scoreOptionsFromRubrics(rubrics), leaves };
    return { people, tickets, rubrics, weights: settings.trackWeights, options };
  }

  /**
   * The freeze checklist and per-person preview for one period, from the same tickets `capture`
   * freezes. A freeze covers everyone, so the gates count the whole organisation; only the
   * per-person rows are limited to `visiblePersonIds` (null = everyone). Writes nothing.
   */
  async preflight(
    periodType: KpiPeriodType,
    periodKey: string,
    visiblePersonIds: ReadonlySet<string> | null,
  ): Promise<PreflightReport & { hygiene: SyncHygieneStats }> {
    parsePeriodKey(periodType, periodKey);
    const [inputs, disputes, leaveSync] = await Promise.all([
      this.loadScoringInputs(),
      listDisputes(this.db),
      leaveSyncStatus(this.db),
    ]);
    const year = periodKey.slice(0, 4);
    const holidaysInYear = [...publicHolidays()].filter((day) => day.startsWith(year)).length;
    const report = runPreflightChecklist(inputs.people, inputs.tickets, disputes, inputs.options.leaves, {
      period: { type: periodType, key: periodKey },
      weights: inputs.weights,
      scoreOptions: inputs.options,
      leaveSync: { ...leaveSync, holidaysInYear },
    });
    return {
      ...report,
      previewDiffs: visiblePersonIds
        ? report.previewDiffs.filter((row) => visiblePersonIds.has(row.personId))
        : report.previewDiffs,
      hygiene: syncHygieneStats(ticketsClosedInPeriod(inputs.tickets, periodBounds(periodType, periodKey))),
    };
  }

  async capture(
    periodType: KpiPeriodType,
    periodKey: string,
    capturedBy: string | null,
    replace?: { reason: string },
  ): Promise<KpiCaptureResult> {
    parsePeriodKey(periodType, periodKey);
    const outcome = await this.db.withAdvisoryLock(727102, async (): Promise<KpiCaptureResult> => {
      const lock = await getKpiPeriodLock(this.db, periodType, periodKey);
      if (lock && !replace) {
        this.log.log(`${periodType} ${periodKey} is already locked, kept as is`);
        return {
          ok: false,
          locked: true,
          message: `งวด ${periodKey} ล็อกคะแนนไว้แล้ว จึงไม่เขียนทับ`,
          lock,
        };
      }
      const previous = lock ? await listKpiSnapshots(this.db, periodType, periodKey) : [];
      const { people, tickets, rubrics, weights, options } = await this.loadScoringInputs();
      const rows = buildPeriodSnapshots(people, tickets, periodType, periodKey, weights, {
        options,
        formulaVersion: FORMULA_VERSION,
        rubricVersion: rubricFingerprint(rubrics),
      });
      const count = await this.db.tx(async (tx) => {
        if (lock) {
          await deleteKpiSnapshots(tx, periodType, periodKey);
        }
        return upsertKpiSnapshots(tx, rows, capturedBy);
      });
      await this.db.audit(
        capturedBy,
        lock ? 'kpi_snapshot.replace' : 'kpi_snapshot.capture',
        `${periodType}:${periodKey}`,
        lock
          ? {
              count,
              reason: replace?.reason,
              previousLock: lock,
              previous: Object.fromEntries(previous.map((row) => [row.personId, row.score.developmentIndex])),
            }
          : { count },
      );
      this.log.log(`captured ${count} KPI rows for ${periodType} ${periodKey}`);
      return { ok: true, count, periodType, periodKey };
    });
    if (!outcome.acquired) {
      throw new Error('KPI snapshot capture already running');
    }
    return outcome.result;
  }
}
