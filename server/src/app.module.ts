import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { AiController } from './api/ai.controller';
import { AnalyticsController } from './api/analytics.controller';
import { BootstrapController } from './api/bootstrap.controller';
import { FeedbackController } from './api/feedback.controller';
import { GovernanceController } from './api/governance.controller';
import { HolidaysController } from './api/holidays.controller';
import { DataSourcesController } from './api/data-sources.controller';
import { OpsController } from './api/ops.controller';
import { MetricsController } from './api/metrics.controller';
import { IntegrationsController } from './api/integrations.controller';
import { KpiSnapshotsController } from './api/kpi-snapshots.controller';
import { MasterDataController } from './api/master-data.controller';
import { OrgController } from './api/org.controller';
import { RbacController } from './api/rbac.controller';
import { RubricsController } from './api/rubrics.controller';
import { ScorecardCyclesController } from './api/scorecard-cycles.controller';
import { SettingsController } from './api/settings.controller';
import { TeamsIntegrationController } from './api/teams-integration.controller';
import { NotificationsController } from './api/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { TimeEntriesController } from './api/time-entries.controller';
import { V2EnterpriseController } from './api/v2-enterprise.controller';
import { WorkItemsController } from './api/work-items.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { DbModule } from './db/db.module';
import { AiCopilotService } from './ai/ai-copilot.service';
import { OpenProjectSyncService } from './integrations/openproject/openproject.sync';
import { KpiSnapshotService } from './kpi/kpi-snapshot.service';
import { RetentionService } from './privacy/retention.service';
import { RubricApprovalService } from './scoring/rubric-approval.service';
import { PeopleScoresService } from './scoring/people-scores.service';
import { ScoreLedgerService } from './scoring/score-ledger.service';
import { TeamsAlertsService } from './integrations/teams/teams-alerts.service';
import { TeamsOutboxService } from './integrations/teams/teams-outbox.service';
import { HrPlusHolidaysService } from './integrations/hrplus/hrplus-holidays.service';
import { HolidayCalendarService } from './calendar/holiday-calendar.service';
import { DataSourcesService } from './integrations/data-sources/data-sources.service';
import { GitLabEventsSyncService } from './integrations/gitlab/gitlab-events-sync.service';

@Module({
  imports: [DbModule, ScheduleModule.forRoot(), AuthModule],
  controllers: [
    BootstrapController,
    FeedbackController,
    WorkItemsController,
    SettingsController,
    ScorecardCyclesController,
    RubricsController,
    IntegrationsController,
    MasterDataController,
    TeamsIntegrationController,
    NotificationsController,
    TimeEntriesController,
    OrgController,
    KpiSnapshotsController,
    AnalyticsController,
    AiController,
    V2EnterpriseController,
    RbacController,
    GovernanceController,
    OpsController,
    MetricsController,
    HolidaysController,
    DataSourcesController,
  ],
  providers: [
    AiCopilotService,
    OpenProjectSyncService,
    KpiSnapshotService,
    ScoreLedgerService,
    PeopleScoresService,
    TeamsOutboxService,
    TeamsAlertsService,
    NotificationsService,
    RubricApprovalService,
    RetentionService,
    HrPlusHolidaysService,
    HolidayCalendarService,
    DataSourcesService,
    GitLabEventsSyncService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
