import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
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
import { AssigneeChangeService } from '../../core/assignee-change.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { WorkBacklogRow, workBacklogRows } from '../../core/work-views';
import { waitsForProgrammer } from '../../../../shared/domain/ticket-owner';
import {
  AssigneeButtonComponent,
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

/** Nobody holds the ticket · somebody does but no Programmer is picked · it has an owner. */
type AssignChip = 'unassigned' | 'no-programmer' | 'assigned';

function assignChipFrom(value: string | null): AssignChip | null {
  return value === 'unassigned' || value === 'no-programmer' || value === 'assigned' ? value : null;
}

@Component({
  selector: 'app-work-backlog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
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
  private readonly assignChoice = signal<AssignChip | null>(
    assignChipFrom(this.route.snapshot.queryParamMap.get('assign')),
  );
  protected readonly assignChip = computed<AssignChip>(() => {
    const chosen = this.assignChoice();
    if (chosen) return chosen;
    return this.canAssign() && this.unassignedCount() > 0 ? 'unassigned' : 'assigned';
  });
  protected readonly assignOptions = computed<FilterChipOption[]>(() => [
    { id: 'unassigned', label: 'ยังไม่มีผู้รับ', count: this.unassignedCount() },
    {
      id: 'no-programmer',
      label: 'รอใส่ Programmer (Backlog)',
      count: this.noProgrammerCount(),
      hint: 'ใบ Backlog ที่ยังมีคนถืออยู่แต่ยังไม่ได้เลือกคนทำ',
    },
    { id: 'assigned', label: 'มีผู้รับแล้ว', count: this.assignedCount() },
  ]);
  /** Keep the chip in the URL so reloads, shared links and the old /work/queue redirect agree. */
  protected setAssignChip(id: string): void {
    const chip = assignChipFrom(id);
    if (!chip) return;
    this.assignChoice.set(chip);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { assign: chip === 'assigned' ? null : chip },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  // The sidebar's queue item links here with ?assign=unassigned; follow it while the page stays open.
  private readonly assignFromUrl = this.route.queryParamMap
    .pipe(takeUntilDestroyed())
    .subscribe((q) => {
      const chip = assignChipFrom(q.get('assign'));
      if (chip) this.assignChoice.set(chip);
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
      return 'งานรอเริ่มของคนที่เลือก';
    }
    return this.isMine() ? 'งานรอเริ่มของฉัน' : 'งานรอเริ่ม';
  });

  protected readonly backlogSubtitle = computed(() => {
    if (this.browse.peopleScope() === 'people') {
      return 'เฉพาะใบ Backlog ของคนที่เลือก (ไม่รวมใบเปิดซ้ำ) · ยังไม่เลือกคนจะว่าง ไม่ดึงคิวทั้งทีมมาแทน';
    }
    if (!this.isMine() && this.assignChip() === 'no-programmer') {
      return 'ใบ DEV ที่มีคนถืออยู่แต่ยังไม่ได้เลือกคนทำ · ใส่ Programmer แล้วคะแนนจะเข้าคนนั้น แม้ใบจะถูกส่งต่อให้คนตรวจหรือคนทดสอบ';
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

  private readonly rowsByChip = computed(() => {
    const waiting = new Set(this.scorecard.tickets().filter(waitsForProgrammer).map((ticket) => ticket.id));
    const groups: Record<AssignChip, WorkBacklogRow[]> = { unassigned: [], 'no-programmer': [], assigned: [] };
    for (const row of this.allBacklogRows()) {
      const chip = row.assignee === 'ยังไม่มีผู้รับ' ? 'unassigned' : waiting.has(row.id) ? 'no-programmer' : 'assigned';
      groups[chip].push(row);
    }
    return groups;
  });

  protected readonly unassignedCount = computed(() => this.rowsByChip().unassigned.length);
  protected readonly noProgrammerCount = computed(() => this.rowsByChip()['no-programmer'].length);
  protected readonly assignedCount = computed(() => this.rowsByChip().assigned.length);

  /** The chips are hidden on a personal list, which then shows every ticket that person holds. */
  protected readonly rows = computed(() =>
    this.isMine() ? this.allBacklogRows() : this.rowsByChip()[this.assignChip()],
  );

  /** Heads pick who does the work straight from this list. */
  protected readonly canPick = computed(
    () => this.canAssign() && !this.isMine() && this.assignChip() === 'no-programmer',
  );

  protected readonly assigneeChange = inject(AssigneeChangeService);

  protected readonly columns = computed<SfGridColumn[]>(() => [
    { field: 'id', headerText: 'รหัส', width: 92, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 190, cellType: 'title-sub' },
    { field: 'trackLabel', headerText: 'สาย', width: 85, visible: false, cellType: 'badge' },
    { field: 'type', headerText: 'ประเภท', width: 96, visible: false, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 72, cellType: 'badge', textAlign: 'Center' },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 96, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'assignee', headerText: this.assignChip() === 'no-programmer' ? 'ผู้ถือใบ' : 'ผู้รับ', width: 115, visible: !this.isMine(), cellType: 'person', personIdField: 'assigneeId' },
    { field: 'status', headerText: 'สถานะ', width: 100, cellType: 'badge', filterLabels: WORKFLOW_STATUS_LABEL_TH },
    ...(this.canPick() ? [{ field: 'pick', headerText: 'จ่ายงาน', width: 116, allowSorting: false, allowFiltering: false }] : []),
    ...(this.assigneeChange.available() ? [{ field: 'handOn', headerText: 'ส่งต่อ', width: 132, allowSorting: false, allowFiltering: false }] : []),
  ]);

  protected readonly aggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'estimateMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
  ];

  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id:
        (this.isMine()
          ? 'my-work-backlog-grid-v4'
          : this.assignChip() === 'no-programmer'
            ? `work-backlog-no-programmer-grid-v4${this.canPick() ? '-pick' : ''}`
            : 'work-backlog-grid-v4') + (this.assigneeChange.available() ? '-hand' : ''),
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

  protected pickPeople(id: string): void {
    this.ticketDetail.open(id, 'people');
  }
}
