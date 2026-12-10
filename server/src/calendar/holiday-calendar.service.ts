import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { setPublicHolidays } from '../../../shared/domain/work-calendar';
import { listHolidays } from '../data/holidays.repo';
import { Db } from '../db/db.service';

/** Other instances (api/worker) pick up a change within this time. */
const REFRESH_MS = 10 * 60_000;

/**
 * Keeps the shared work calendar (shared/domain/work-calendar.ts) in step with public_holidays,
 * so workingDaysLeft, addWorkingDays, Auto-SLA and weekly quotas skip company holidays.
 * Loaded on boot, after every change made through this instance, and every 10 minutes.
 */
@Injectable()
export class HolidayCalendarService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(HolidayCalendarService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly db: Db) {}

  async onModuleInit(): Promise<void> {
    await this.reload();
    this.timer = setInterval(() => void this.reload(), REFRESH_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reloads active holidays. A failure keeps the calendar it already has. */
  async reload(): Promise<number> {
    try {
      const holidays = await listHolidays(this.db, { activeOnly: true });
      setPublicHolidays(holidays.map((h) => ({ date: h.date, name: h.nameTh })));
      return holidays.length;
    } catch (error) {
      this.log.warn(`Holiday calendar not reloaded: ${error instanceof Error ? error.message : error}`);
      return -1;
    }
  }
}
