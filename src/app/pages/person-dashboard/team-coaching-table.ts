import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import { buildCoachingInsights } from '../../core/analytics';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { ScorecardService } from '../../core/scorecard.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../shared/sf/sf-grid/sf-grid';
import { ClosedDataNoticeComponent, PersonAvatarComponent, SectionCardComponent } from '../../shared/ui';

/** One row per person of the chosen team: monthly trend, strengths and what to talk about 1-on-1. */
@Component({
  selector: 'app-team-coaching-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClosedDataNoticeComponent, PersonAvatarComponent, RouterLink, SectionCardComponent, SfGridComponent],
  template: `
    <app-closed-data-notice [source]="closedSource" />
    <app-section-card
      title="แนวทางโค้ชรายคนของทั้งทีม"
      subtitle="แนวโน้มรายเดือน จุดแข็ง และเรื่องที่ควรคุยแบบ 1-on-1 · กดชื่อเพื่อเปิดกราฟของคนนั้น"
      [badge]="rows().length.toLocaleString('th-TH') + ' คน'"
      badgeTone="info"
    >
      <ng-template #personTpl let-data>
        <a
          class="no-underline"
          [routerLink]="['/workspace/people', data.personId]"
          [queryParams]="{ tab: 'analysis' }"
          [attr.aria-label]="'เปิดวิเคราะห์รายคนของ ' + data.nickname"
        >
          <app-person-avatar [personId]="data.personId" [name]="data.nickname" [showName]="true" size="xs" />
        </a>
      </ng-template>
      <app-sf-grid
        [data]="rows()"
        [columns]="columns"
        [cellTemplates]="{ nickname: personTpl }"
        [options]="gridOptions"
      />
    </app-section-card>
  `,
})
export class TeamCoachingTableComponent {
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly rows = computed(() => {
    // The person chosen on this page narrows the charts, not this list of the whole team.
    const scope = { ...this.workspace.scope(), personId: '', personIds: [], statusScope: 'all' as const };
    const team = new Set(this.workspace.teamPeopleIds());
    return buildCoachingInsights(
      this.scorecard.roster().filter((person) => team.has(person.id)),
      filterTicketsByWorkspace(this.closedSource.tickets(), this.scorecard.people(), scope, this.workspace.activeCycle()),
      { leaves: this.scorecard.leaves() },
    );
  });

  protected readonly columns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 160 },
    { field: 'trackLabel', headerText: 'สายงาน', width: 95 },
    { field: 'trendLabel', headerText: 'แนวโน้ม', width: 155 },
    { field: 'trendSlope', headerText: 'เปลี่ยนต่อเดือน', width: 100, textAlign: 'Right', format: 'N2' },
    { field: 'onTimePct', headerText: 'ตรงเวลา %', width: 98, textAlign: 'Right', format: 'N1' },
    { field: 'estimationAccuracyPct', headerText: 'แม่น %', width: 88, textAlign: 'Right', format: 'N1' },
    { field: 'firstPassPct', headerText: 'ผ่านแรก %', width: 98, textAlign: 'Right', format: 'N1' },
    { field: 'strengthNote', headerText: 'จุดแข็งที่พบ', width: 200 },
    { field: 'coachingFocus', headerText: 'คำแนะนำโค้ช (1-on-1)', width: 260 },
  ];
  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'coaching-insights-grid-v4',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'coaching-insights',
  });
}
