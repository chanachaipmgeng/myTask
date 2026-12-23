import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { thaiCronJob } from '../../common/job-schedule';
import { mapPool } from '../../common/ttl-cache';
import { APP_CONFIG, AppConfig, jobsEnabled } from '../../config';
import { missingGitLabUsernames } from '../../data/gitlab-status.repo';
import { listPeople } from '../../data/people.repo';
import { Db } from '../../db/db.service';
import { refreshGitEvents } from './gitlab-events-store';
import { resolveGitLabConnection } from './gitlab-resolver';

const GIT_EVENTS_SYNC_LOCK = 727311;

/**
 * Keeps gitlab_user_events warm: every active person with a GitLab username is refreshed on
 * GITLAB_EVENTS_SYNC_CRON (default every 30 min), so /mygit and the team heatmap read stored data.
 */
@Injectable()
export class GitLabEventsSyncService implements OnModuleInit {
  private readonly log = new Logger(GitLabEventsSyncService.name);

  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  onModuleInit(): void {
    if (!jobsEnabled(this.config)) return;
    const expr = this.config.gitlab.eventsCron;
    if (!expr) return;
    try {
      const job = thaiCronJob(expr, () => {
        void this.syncAll();
      });
      this.schedulerRegistry.addCronJob('gitlab-events-sync', job);
      job.start();
      this.log.log(`GitLab events sync registered: ${expr}`);
    } catch (error) {
      this.log.warn(`Invalid GITLAB_EVENTS_SYNC_CRON "${expr}": ${error instanceof Error ? error.message : error}`);
    }
  }

  async syncAll(): Promise<{ refreshed: number; failed: number } | null> {
    const gitlab = await resolveGitLabConnection(this.db, this.config);
    if (!gitlab) return null;
    const outcome = await this.db.withAdvisoryLock(GIT_EVENTS_SYNC_LOCK, async () => {
      const missing = await missingGitLabUsernames(this.db);
      const usernames = [
        ...new Set(
          (await listPeople(this.db, true))
            .map((p) => (p.gitlabUsername ?? '').trim())
            .filter((u) => u && !missing.has(u.toLowerCase())),
        ),
      ];
      let refreshed = 0;
      let failed = 0;
      await mapPool(usernames, 4, async (username) => {
        try {
          await refreshGitEvents(this.db, gitlab.client, username);
          refreshed += 1;
        } catch {
          failed += 1;
        }
      });
      this.log.log(`GitLab events: refreshed ${refreshed}, failed ${failed}`);
      return { refreshed, failed };
    });
    return outcome.acquired ? outcome.result : null;
  }
}
