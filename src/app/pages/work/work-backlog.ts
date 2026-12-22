import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { canAssignWork, currentViewer } from '../../core/admin-settings';
import { QueuePage } from '../queue/queue';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { viewerTeamId } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { workBacklogRows } from '../../core/work-views';
import {
  FilterChipOption,
  FilterChipsComponent,
  LoadingSkeletonComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
} from '../../shared/ui';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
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
    SfGridComponent,
    FilterChipsComponent,
    QueuePage,
    LoadingSkeletonComponent,
    SfMessageComponent,
  ],
  templateUrl: './work-backlog.html',
})
export class WorkBacklog {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly canAssign = canAssignWork;
  private readonly assignChoice = signal<'unassigned' | 'assigned' | null>(
    this.route.snapshot.queryParamMap.get('assign') === 'unassigned'
      ? 'unassigned'
      : this.route.snapshot.queryParamMap.get('assign') === 'assigned'
        ? 'assigned'
        : null,
  );
  protected readonly assignChip = computed<'unassigned' | 'assigned'>(() => {
    const chosen = this.assignChoice();
    if (chosen) return chosen;
    return this.canAssign() && this.unassignedCount() > 0 ? 'unassigned' : 'assigned';
  });
  protected readonly assignOptions = computed<FilterChipOption[]>(() => [
    { id: 'unassigned', label: 'ยังไม่มีผู้รับ', count: this.unassignedCount() },
    { id: 'assigned', label: 'มีผู้รับแล้ว', count: this.assignedCount() },
  ]);
  /** Keep the chip in the URL so reloads, shared links and the old /work/queue redirect agree. */
  protected setAssignChip(id: string): void {
    if (id !== 'unassigned' && id !== 'assigned') return;
    this.assignChoice.set(id);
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
      const val = q.get('assign');
      if (val === 'unassigned' || val === 'assigned') {
        this.assignChoice.set(val);
      }
    });
  private readonly scorecard = inject(ScorecardService);
  protected readonly dataState = this.scorecard.ticketsDataState;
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
      : 'ใบ Backlog ทั้งที่มีผู้รับแล้วและยังไม่มีผู้รับ (ไม่รวมใบเปิดซ้ำ ซึ่งนับในชิป“รอเริ่ม”) · คิวจ่ายงานนับเฉพาะใบที่ยังไม่มีผู้รับ';
  });

  /** Sibling of this page inside whichever work shell hosts it (/work or /org/teams/:id/work). */
  protected readonly boardLink = '../board';

  private readonly allBacklogRows = computed(() => {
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
    return workBacklogRows(backlog, people, { statusScope: 'all', track: 'All', query: '', dueBucket: 'all' });
  });

  protected readonly unassignedCount = computed(
    () => this.allBacklogRows().filter((row) => row.assignee === 'ยังไม่มีผู้รับ').length,
  );
  protected readonly assignedCount = computed(
    () => this.allBacklogRows().filter((row) => row.assignee !== 'ยังไม่มีผู้รับ').length,
  );

  protected readonly rows = computed(() => {
    const rows = this.allBacklogRows();
    if (this.assignChip() === 'assigned') {
      return rows.filter((row) => row.assignee !== 'ยังไม่มีผู้รับ');
    }
    if (this.assignChip() === 'unassigned') {
      return rows.filter((row) => row.assignee === 'ยังไม่มีผู้รับ');
    }
    return rows;
  });

  protected readonly columns = computed<SfGridColumn[]>(() => [
    { field: 'id', headerText: 'รหัส', width: 102, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 210, cellType: 'title-sub' },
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
      id: this.isMine() ? 'my-work-backlog-grid-v3' : 'work-backlog-grid-v3',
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
