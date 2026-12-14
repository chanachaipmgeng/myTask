import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { canAssignWork, currentViewer } from '../../core/admin-settings';
import { QueuePage } from '../queue/queue';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { listBrowsePersonOptions, viewerTeamId } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { workBacklogRows } from '../../core/work-views';
import {
  FilterChipsComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  TicketBrowseBarComponent,
} from '../../shared/ui';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { workHubBacklogTickets } from './work-browse';
import { WorkHubFilter } from './work-hub-filter';

@Component({
  selector: 'app-work-backlog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    SfButtonComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    TicketBrowseBarComponent,
    SfGridComponent,
    FilterChipsComponent,
    QueuePage,
  ],
  templateUrl: './work-backlog.html',
})
export class WorkBacklog {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly canAssign = canAssignWork;
  protected readonly assignChip = signal(
    this.route.snapshot.queryParamMap.get('assign') === 'unassigned' ? 'unassigned' : 'assigned',
  );
  protected readonly assignOptions = [
    { id: 'unassigned', label: 'ยังไม่มีผู้รับ' },
    { id: 'assigned', label: 'มีผู้รับแล้ว' },
  ];
  /** Keep the chip in the URL so the shell's «คิวจ่ายงาน» tab, reloads and shared links agree. */
  protected setAssignChip(id: string): void {
    if (id !== 'unassigned' && id !== 'assigned') return;
    this.assignChip.set(id);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { assign: id === 'unassigned' ? 'unassigned' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  // The sidebar's queue item links here with ?assign=unassigned; follow it while the page stays open.
  private readonly assignFromUrl = this.route.queryParamMap
    .pipe(takeUntilDestroyed())
    .subscribe((q) => {
      this.assignChip.set(q.get('assign') === 'unassigned' ? 'unassigned' : 'assigned');
    });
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
      return 'เฉพาะใบ Backlog ของคนที่เลือก (ไม่รวมใบเปิดซ้ำ) · ยังไม่เลือกคนจะว่าง ไม่ดึงคิวทั้งทีมมาแทน';
    }
    return this.isMine()
      ? 'ใบ Backlog ที่รับผิดชอบแล้วยังรอเริ่มงาน (ไม่รวมใบเปิดซ้ำ) · เปิดบอร์ดเพื่อเริ่มได้'
      : 'ใบ Backlog ทั้งที่มีผู้รับแล้วและยังไม่มีผู้รับ (ไม่รวมใบเปิดซ้ำ ซึ่งนับในชิป「รอเริ่ม」) · คิวจ่ายงานนับเฉพาะใบที่ยังไม่มีผู้รับ';
  });

  /** Sibling of this page inside whichever work shell hosts it (/work or /org/teams/:id/work). */
  protected readonly boardLink = '../board';

  protected readonly rows = computed(() => {
    const people = this.scorecard.people();
    const options = this.hub.filterOptions(people);
    const globalTeam = this.hub.teamId() || this.workspace.teamId();
    const backlog = workHubBacklogTickets(
      this.scorecard.tickets(),
      people,
      options,
      this.browseQuery(),
      globalTeam,
    );
    const rows = workBacklogRows(backlog, people, { statusScope: 'all', track: 'All', query: '', dueBucket: 'all' });
    if (this.assignChip() === 'assigned') {
      return rows.filter((row) => row.assignee !== 'ยังไม่มีผู้รับ');
    }
    if (this.assignChip() === 'unassigned') {
      return rows.filter((row) => row.assignee === 'ยังไม่มีผู้รับ');
    }
    return rows;
  });

  protected onBrowsePeopleScope(value: string): void {
    this.browse.setPeopleScope(value);
  }

  protected onBrowsePeople(ids: string[]): void {
    this.browse.setPersonIds(ids);
  }

  protected readonly columns = computed<SfGridColumn[]>(() => [
    { field: 'id', headerText: 'รหัส', width: 102, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 210 },
    { field: 'trackLabel', headerText: 'สาย', width: 85, cellType: 'badge' },
    { field: 'type', headerText: 'ประเภท', width: 100, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 78, cellType: 'badge', textAlign: 'Center' },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 88, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'assignee', headerText: 'ผู้รับ', width: 125, visible: !this.isMine(), cellType: 'person', personIdField: 'assigneeId' },
    { field: 'status', headerText: 'สถานะ', width: 105, cellType: 'badge' },
  ]);

  protected readonly aggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'estimateMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
  ];

  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: this.isMine() ? 'my-work-backlog-grid-v2' : 'work-backlog-grid-v2',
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
