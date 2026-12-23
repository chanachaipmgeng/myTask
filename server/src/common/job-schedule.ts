import { CronJob } from 'cron';

/**
 * Every schedule in this app (code and .env) is written in Thai time. Containers and Linux
 * servers run in UTC, so the zone is given here instead of being left to the server clock.
 */
export const JOB_TIME_ZONE = 'Asia/Bangkok';

/** Options for @Cron. */
export const THAI_TIME = { timeZone: JOB_TIME_ZONE } as const;

/** A job whose cron expression comes from configuration. Not started; throws on a bad expression. */
export function thaiCronJob(expression: string, run: () => void): CronJob {
  return new CronJob(expression, run, null, false, JOB_TIME_ZONE);
}
