import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { thaiCronJob } from '../../common/job-schedule';
import { HolidaySyncResult, holidaySyncRange } from '../../../../shared/domain/holidays';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { Db } from '../../db/db.service';
import { DataSourceNotConfiguredError, DataSourcesService } from '../data-sources/data-sources.service';

const HOLIDAY_SYNC_LOCK = 727301;

/** Kept for callers that catch it: no holiday source is configured. */
export { DataSourceNotConfiguredError as HrPlusNotConfiguredError };

/**
 * Keeps public_holidays in step with HR. The endpoint and token come from the holiday data source
 * on /admin/data-integration, or HRPLUS_URL/HRPLUS_TOKEN when none is set up there.
 */
@Injectable()
export class HrPlusHolidaysService implements OnModuleInit {
  private readonly log = new Logger(HrPlusHolidaysService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly dataSources: DataSourcesService,
  ) {}

  async isConfigured(): Promise<boolean> {
    return (await this.dataSources.holidaySource()) !== null;
  }

  onModuleInit(): void {
    if (!jobsEnabled(this.config)) return;
    const expr = this.config.hrplus.holidayCron;
    if (!expr) return;
    try {
      const job = thaiCronJob(expr, () => {
        void this.scheduledSync();
      });
      this.schedulerRegistry.addCronJob('hrplus-holiday-sync', job);
      job.start();
      this.log.log(`HRPlus holiday sync registered: ${expr}`);
    } catch (error) {
      this.log.warn(`Invalid HRPLUS_HOLIDAY_SYNC_CRON "${expr}": ${error instanceof Error ? error.message : error}`);
    }
  }

  /** Fetches [start, end] and applies it in one transaction. */
  sync(range: { start: string; end: string }, actorId: string | null): Promise<HolidaySyncResult> {
    return this.dataSources.syncHolidays(range, actorId);
  }

  /** Monthly: this year and next year (next year's calendar is usually published late in the year). */
  private async scheduledSync(): Promise<void> {
    if (!(await this.isConfigured())) return;
    const outcome = await this.db.withAdvisoryLock(HOLIDAY_SYNC_LOCK, async () => {
      const year = new Date().getFullYear();
      for (const y of [year, year + 1]) {
        try {
          const result = await this.sync(holidaySyncRange(y), null);
          this.log.log(
            `HRPlus holidays ${y}: fetched ${result.fetched}, added ${result.added}, updated ${result.updated}, removed ${result.removed}`,
          );
        } catch (error) {
          this.log.warn(`HRPlus holiday sync ${y} failed: ${error instanceof Error ? error.message : error}`);
        }
      }
    });
    if (!outcome.acquired) this.log.log('HRPlus holiday sync skipped: another instance holds the lock');
  }
}
