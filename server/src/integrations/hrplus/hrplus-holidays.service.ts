import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import {
  HolidaySyncResult,
  HrPlusHoliday,
  holidaySyncRange,
  parseHrPlusHolidays,
} from '../../../../shared/domain/holidays';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { HolidayCalendarService } from '../../calendar/holiday-calendar.service';
import { applyHrPlusHolidays } from '../../data/holidays.repo';
import { Db } from '../../db/db.service';

const HOLIDAY_SYNC_LOCK = 727301;
const FETCH_TIMEOUT_MS = 20_000;

export class HrPlusNotConfiguredError extends Error {
  constructor() {
    super('ยังไม่ได้ตั้งค่า HRPLUS_TOKEN สำหรับซิงก์วันหยุดจาก HRPlus');
  }
}

/** Fetches public holidays from HRPlus and keeps the public_holidays table in step. */
@Injectable()
export class HrPlusHolidaysService implements OnModuleInit {
  private readonly log = new Logger(HrPlusHolidaysService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly calendar: HolidayCalendarService,
  ) {}

  get configured(): boolean {
    return Boolean(this.config.hrplus.token);
  }

  onModuleInit(): void {
    if (!jobsEnabled(this.config) || !this.configured) return;
    const expr = this.config.hrplus.holidayCron;
    if (!expr) return;
    try {
      const job = new CronJob(expr, () => {
        void this.scheduledSync();
      });
      this.schedulerRegistry.addCronJob('hrplus-holiday-sync', job);
      job.start();
      this.log.log(`HRPlus holiday sync registered: ${expr}`);
    } catch (error) {
      this.log.warn(`Invalid HRPLUS_HOLIDAY_SYNC_CRON "${expr}": ${error instanceof Error ? error.message : error}`);
    }
  }

  /** GET {HRPLUS_URL}/plus/employee/public-holiday?start=&end= */
  async fetchHolidays(start: string, end: string): Promise<HrPlusHoliday[]> {
    if (!this.configured) throw new HrPlusNotConfiguredError();
    const url = new URL('/plus/employee/public-holiday', `${this.config.hrplus.url}/`);
    url.searchParams.set('start', start);
    url.searchParams.set('end', end);
    const response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${this.config.hrplus.token}` },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403 ? ' (token หมดอายุหรือไม่มีสิทธิ์)' : '';
      throw new Error(`HRPlus ตอบกลับ HTTP ${response.status}${hint}`);
    }
    return parseHrPlusHolidays(await response.json());
  }

  /** Fetches [start, end] from HRPlus and applies it in one transaction. */
  async sync(range: { start: string; end: string }, actorId: string | null): Promise<HolidaySyncResult> {
    const incoming = await this.fetchHolidays(range.start, range.end);
    const result = await this.db.tx((tx) => applyHrPlusHolidays(tx, range, incoming, actorId));
    await this.db.audit(actorId, 'holidays.sync_hrplus', 'public_holidays', result);
    await this.calendar.reload();
    return result;
  }

  /** Monthly: this year and next year (next year's calendar is usually published late in the year). */
  private async scheduledSync(): Promise<void> {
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
