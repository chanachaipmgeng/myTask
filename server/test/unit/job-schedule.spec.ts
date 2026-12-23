import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { AppConfig, readConfig } from '../../src/config';
import { DataSourcesService } from '../../src/integrations/data-sources/data-sources.service';
import { GitLabEventsSyncService } from '../../src/integrations/gitlab/gitlab-events-sync.service';
import { HrPlusHolidaysService } from '../../src/integrations/hrplus/hrplus-holidays.service';
import { OpenProjectSyncService } from '../../src/integrations/openproject/openproject.sync';
import { TeamsAlertsService } from '../../src/integrations/teams/teams-alerts.service';
import { TeamsOutboxService } from '../../src/integrations/teams/teams-outbox.service';
import { KpiSnapshotService } from '../../src/kpi/kpi-snapshot.service';
import { RetentionService } from '../../src/privacy/retention.service';
import { RubricApprovalService } from '../../src/scoring/rubric-approval.service';
import { ScoreLedgerService } from '../../src/scoring/score-ledger.service';

/** Containers and Linux servers run in UTC; the schedules in the manuals are Thai time. */
const THAI = 'Asia/Bangkok';

interface CronMeta {
  cronTime: string;
  timeZone?: string;
}

/** What @Cron stored on each method of a service. */
function cronMethods(service: { prototype: object }): { name: string; meta: CronMeta }[] {
  // Descriptors, so getters are not run on the bare prototype.
  return Object.entries(Object.getOwnPropertyDescriptors(service.prototype))
    .filter(([name, d]) => name !== 'constructor' && typeof d.value === 'function')
    .map(([name, d]) => ({ name, meta: Reflect.getMetadata('SCHEDULE_CRON_OPTIONS', d.value as object) as CronMeta }))
    .filter((entry) => Boolean(entry.meta));
}

/** Registers the jobs a service adds at boot, without letting any of them fire. */
async function bootJobs(start: (config: AppConfig, registry: SchedulerRegistry) => unknown): Promise<Map<string, CronJob>> {
  const registry = new SchedulerRegistry();
  await start(readConfig({ APP_ROLE: 'worker' }), registry);
  const jobs = registry.getCronJobs();
  for (const job of jobs.values()) void job.stop();
  return jobs as Map<string, CronJob>;
}

describe('scheduled jobs run on Thai time', () => {
  it('locks the KPI period at 02:00 in Thailand on the 1st, whatever the server clock zone is', () => {
    const capture = cronMethods(KpiSnapshotService).find((m) => m.name === 'scheduledCapture');
    assert.ok(capture, 'scheduledCapture must be a cron');
    const next = new CronJob(capture.meta.cronTime, () => undefined, null, false, capture.meta.timeZone ?? 'UTC').nextDate();
    const thai = next.setZone(THAI);
    assert.equal(`${thai.day} ${thai.toFormat('HH:mm')}`, '1 02:00');
  });

  it('gives every @Cron method the Thai time zone', () => {
    const services = [
      KpiSnapshotService,
      RetentionService,
      RubricApprovalService,
      ScoreLedgerService,
      TeamsAlertsService,
      TeamsOutboxService,
    ];
    const all = services.flatMap((s) => cronMethods(s).map((m) => ({ id: `${s.name}.${m.name}`, zone: m.meta.timeZone })));
    assert.equal(all.length, 7);
    assert.deepEqual(all.filter((m) => m.zone !== THAI), []);
  });

  it('gives every job set from .env the Thai time zone', async () => {
    const db = { query: async () => [] } as never;
    const none = undefined as never;
    const jobs = new Map<string, CronJob>();
    for (const boot of [
      (c: AppConfig, r: SchedulerRegistry) => new DataSourcesService(db, c, r, none).onModuleInit(),
      (c: AppConfig, r: SchedulerRegistry) => new HrPlusHolidaysService(db, c, r, none).onModuleInit(),
      (c: AppConfig, r: SchedulerRegistry) => new GitLabEventsSyncService(db, c, r).onModuleInit(),
      (c: AppConfig, r: SchedulerRegistry) => {
        const sync = Object.assign(Object.create(OpenProjectSyncService.prototype) as object, {
          db,
          config: c,
          schedulerRegistry: r,
          log: { log: () => undefined, warn: () => undefined },
          catchUpIfStale: async () => undefined,
        }) as unknown as OpenProjectSyncService;
        return sync.onModuleInit();
      },
    ]) {
      for (const [name, job] of await bootJobs(boot)) jobs.set(name, job);
    }
    assert.deepEqual([...jobs.keys()].sort(), [
      'gitlab-events-sync',
      'hr-leave-sync',
      'hrplus-holiday-sync',
      'openproject-sync',
      'openproject-sync-watchdog',
    ]);
    const zones = [...jobs].map(([name, job]) => [name, job.cronTime.timeZone]);
    assert.deepEqual(zones.filter(([, zone]) => zone !== THAI), []);
  });
});
