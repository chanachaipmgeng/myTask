import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { currentViewer } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { filterBacklogForBrowse, listBrowsePersonOptions, viewerTeamId } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { workBacklogRows } from '../../core/work-views';
import { SectionCardComponent, TicketBrowseBarComponent } from '../../shared/ui';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { workHubBaseTickets } from './work-browse';
import { WorkHubFilter } from './work-hub-filter';

@Component({
  selector: 'app-work-backlog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, RouterLink, SectionCardComponent, TicketBrowseBarComponent, SfGridComponent],
  templateUrl: './work-backlog.html',
})
export class WorkBacklog {
  private readonly scorecard = inject(ScorecardService);
  private readonly hub = inject(WorkHubFilter);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  protected readonly personOptions = computed(() => listBrowsePersonOptions(this.scorecard.people()));

  protected readonly isMine = computed(() => this.browse.peopleScope() === 'mine');

  protected readonly backlogTitle = computed(() => {
    if (this.browse.peopleScope() === 'people') {
      return 'งานรอจัดของคนที่เลือก';
    }
    return this.isMine() ? 'งานรอจัดของฉัน' : 'งานรอจัด';
  });

  protected readonly backlogSubtitle = computed(() => {
    if (this.browse.peopleScope() === 'people') {
      return 'เฉพาะใบ Backlog ของคนที่เลือก · ยังไม่เลือกคนจะว่าง ไม่ดึงคิวทั้งทีมมาแทน';
    }
    return this.isMine()
      ? 'ใบที่รับผิดชอบแล้วยังรอเริ่มงาน · เปิดบอร์ดเพื่อเริ่มได้'
      : 'ใบ Backlog ของทีมคุณ และใบที่ยังไม่มีผู้รับ · จัดคิวเต็มรูปแบบได้ที่คิวจ่ายงาน';
  });

  protected readonly boardLink = computed(() => '/work/board');

  protected readonly rows = computed(() => {
    const people = this.scorecard.people();
    const options = this.hub.filterOptions(people);
    const base = workHubBaseTickets(this.scorecard.tickets(), people, options);
    const globalTeam = this.hub.teamId() || this.workspace.teamId();
    const backlog = filterBacklogForBrowse(base, people, this.browseQuery(), globalTeam);
    return workBacklogRows(backlog, people, { statusScope: 'all', track: 'All', query: '', dueBucket: 'all' });
  });

  protected onBrowsePeopleScope(value: string): void {
    this.browse.setPeopleScope(value);
  }

  protected onBrowsePeople(ids: string[]): void {
    this.browse.setPersonIds(ids);
  }

  protected readonly columns = computed<SfGridColumn[]>(() => [
    { field: 'id', headerText: 'รหัส', width: 120, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 280 },
    { field: 'trackLabel', headerText: 'สาย', width: 125, cellType: 'badge' },
    { field: 'type', headerText: 'ประเภท', width: 125, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 80, cellType: 'badge', textAlign: 'Center' },
    { field: 'estimateMd', headerText: 'Estimate MD', width: 120, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'assignee', headerText: 'ผู้รับ', width: 150, visible: !this.isMine(), cellType: 'person', personIdField: 'assigneeId' },
    { field: 'status', headerText: 'สถานะ', width: 125, cellType: 'badge' },
  ]);

  protected readonly aggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'estimateMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
  ];

  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: this.isMine() ? 'my-work-backlog-grid' : 'work-backlog-grid',
      filtering: 'Excel',
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      exportFileName: this.isMine() ? 'my-backlog' : 'team-backlog',
      search: false,
    }),
  );

  protected openTicket(id: string): void {
    if (id) {
      this.ticketDetail.open(id);
    }
  }
}
