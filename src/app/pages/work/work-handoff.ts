import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { computeHandoffSlaSummary } from '../../../../shared/domain/multi-team';
import { filterTicketsByWorkspace, listWorkspaceTrackChipOptions } from '../../../../shared/domain/workspace-scope';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import {
  browseTeamClashes,
  countTicketBrowseStatuses,
  filterTicketsByPeople,
  filterTicketsForBrowse,
  listBrowsePersonOptions,
  viewerTeamId,
} from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  FormFieldComponent,
  PageHeadComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  TicketBrowseBarComponent,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-work-handoff',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    SectionCardComponent,
    StatusBadgeComponent,
    FilterChipsComponent,
    TicketBrowseBarComponent,
    SfChartComponent,
    SfGridComponent,
    SfMessageComponent,
  ],
  templateUrl: './work-handoff.html',
})
export class WorkHandoffPage {
  protected readonly scorecard = inject(ScorecardService);
  protected readonly theme = inject(ThemeService);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);

  protected readonly role = effectiveRole;
  protected readonly onlyOverSla = signal<boolean>(false);
  protected readonly handoffTab = signal<'overview' | 'tickets'>('overview');
  protected readonly agingTrackCount = computed(
    () =>
      this.stageAgingData().filter(
        (row) => row.inProgressHours + row.reviewHours + row.qaHours + row.blockedHours > 0,
      ).length,
  );
  protected readonly handoffTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'overview', label: 'อายุงานตามสาย', count: this.agingTrackCount() },
    { id: 'tickets', label: 'รายการใบงานค้าง SLA', count: this.filteredTickets().length },
  ]);
  protected setHandoffTab(id: string): void {
    this.handoffTab.set(id === 'tickets' ? 'tickets' : 'overview');
  }

  protected readonly trackOptions = computed(() => {
    const chips = listWorkspaceTrackChipOptions(this.scorecard.people(), this.scorecard.tickets());
    return chips.map((c) => ({
      text: c.id === 'All' ? 'สายงาน: ทั้งหมด' : `${c.label} (${c.id})`,
      value: c.id,
    }));
  });
  protected readonly slaChipOptions: FilterChipOption[] = [
    { id: 'all', label: 'ทั้งหมด' },
    { id: 'over', label: 'เฉพาะที่เกิน SLA' },
  ];
  protected readonly slaChipValue = computed(() => (this.onlyOverSla() ? 'over' : 'all'));

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  protected readonly personOptions = computed(() => listBrowsePersonOptions(this.scorecard.people()));

  /** Global ยังเป็นเจ้าของทีม/สาย/งวด — คนกับสถานะใบเป็นของแถบนี้ */
  private readonly baseTickets = computed(() => {
    const scope = this.workspace.scope();
    return filterTicketsByWorkspace(
      this.scorecard.tickets(),
      this.scorecard.people(),
      { ...scope, personId: '', personIds: [], statusScope: 'all' },
      this.workspace.activeCycle(),
    );
  });

  private readonly peopleTickets = computed(() => {
    const query = this.browseQuery();
    if (browseTeamClashes(query, this.workspace.teamId())) {
      return [];
    }
    return filterTicketsByPeople(this.baseTickets(), this.scorecard.people(), query);
  });

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.peopleTickets()));

  /** ฐานรายงานตาม Global Filter แล้วค่อยตัดด้วยแถบดูใบงาน (ชิป SLA ของหน้ายังอยู่) */
  protected readonly report = computed(() => {
    const query = this.browseQuery();
    const tickets = browseTeamClashes(query, this.workspace.teamId())
      ? []
      : filterTicketsForBrowse(this.baseTickets(), this.scorecard.people(), query);
    return computeHandoffSlaSummary(tickets, this.scorecard.stageLogs(), this.scorecard.people());
  });

  protected onBrowsePeopleScope(value: string): void {
    this.browse.setPeopleScope(value);
  }

  protected onBrowsePeople(ids: string[]): void {
    this.browse.setPersonIds(ids);
  }

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }
  protected readonly kpis = computed(() => this.report().kpis);
  protected readonly stageAgingData = computed(() => this.report().stageAging);
  protected readonly blockerMatrix = computed(() => this.report().blockerMatrix);
  protected readonly trackFilter = computed(() => this.workspace.track());

  protected readonly filteredTickets = computed(() => {
    let list = this.report().tickets;
    if (this.onlyOverSla()) {
      list = list.filter((t) => t.isOverSla);
    }
    return list;
  });

  protected readonly primaryXAxis = {
    valueType: 'Category' as const,
    title: 'สายงาน',
    majorGridLines: { width: 0 },
  };

  protected readonly primaryYAxis = {
    title: 'ชั่วโมงค้างสะสมรวม (ชม.)',
    lineStyle: { width: 0 },
    majorTickLines: { width: 0 },
  };

  protected readonly stageAgingSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.stageAgingData();
    return [
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'inProgressHours', name: 'กำลังทำ', fill: '#2746b3', columnWidth: 0.6 },
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'reviewHours', name: 'ตรวจโค้ด', fill: '#7c3aed', columnWidth: 0.6 },
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'qaHours', name: 'กำลังตรวจ QA', fill: '#0284c7', columnWidth: 0.6 },
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'blockedHours', name: 'ติดบล็อก', fill: '#e11d48', columnWidth: 0.6, cornerRadius: { topRight: 4, bottomRight: 4 } },
    ];
  });

  protected readonly stageAgingOptions: SfChartOptions = {
    height: '280px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'stage-aging-by-track',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center' },
    tooltip: { enable: true, shared: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b> ชม.' },
  };

  protected readonly gridColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัสใบงาน', width: 105, textAlign: 'Left' },
    { field: 'status', headerText: 'สถานะค้าง', width: 140, textAlign: 'Left' },
    { field: 'title', headerText: 'ชื่องาน / รายละเอียด', width: 190, textAlign: 'Left' },
    { field: 'owner', headerText: 'เจ้าของงานหลัก', width: 150, textAlign: 'Left', cellType: 'person' },
    { field: 'ownerTrack', headerText: 'สายเจ้าของ', width: 105, visible: false, cellType: 'badge' },
    { field: 'reviewerOrQa', headerText: 'ผู้ตรวจ/ผู้รับช่วง', width: 150, textAlign: 'Left', cellType: 'person' },
    { field: 'hoursSpent', headerText: 'เวลาค้างสะสม', width: 115, textAlign: 'Right', cellType: 'metric', format: 'N1' },
    { field: 'slaHours', headerText: 'เกณฑ์ SLA', width: 95, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'action', headerText: 'การจัดการ', width: 110, textAlign: 'Center' },
  ];

  protected readonly groupBy = signal<'none' | 'track' | 'assignee' | 'status'>('none');
  protected readonly groupByChips: FilterChipOption[] = [
    { id: 'none', label: 'ไม่จัดกลุ่ม' },
    { id: 'track', label: 'ตามสาย' },
    { id: 'assignee', label: 'ตามเจ้าของงาน' },
    { id: 'status', label: 'ตามสถานะ' },
  ];

  protected readonly gridOptions = computed<SfGridOptions>(() => {
    const groupBy = this.groupBy();
    const groupField =
      groupBy === 'track'
        ? 'ownerTrack'
        : groupBy === 'assignee'
          ? 'owner'
          : groupBy === 'status'
            ? 'status'
            : '';
    return listGridOptions({
      id: 'work-handoff-grid-v2',
      filtering: 'Excel',
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      autoFreezeDesktop: 2,
      exportFileName: 'handoff-sla',
      grouping: Boolean(groupField),
      groupColumns: groupField ? [groupField] : [],
    });
  });

  protected setGroupBy(id: string): void {
    if (id === 'track' || id === 'assignee' || id === 'status' || id === 'none') {
      this.groupBy.set(id);
    }
  }

  protected readonly statusToneMap: Record<string, BadgeTone> = {
    'Code Review': 'violet',
    'Ready for QA': 'coral',
    'In QA': 'info',
    blocked: 'danger',
  };

  protected setTrack(value: unknown): void {
    this.workspace.setTrack(String(value ?? 'All'));
  }

  protected toggleOverSla(): void {
    this.onlyOverSla.update((v) => !v);
  }

  protected setSlaChip(value: string): void {
    this.onlyOverSla.set(value === 'over');
  }

  /** คลิกแท่ง Stage Aging → ตั้งสายงานแล้วไปรายการงาน (สถานะจาก series) */
  protected onStageAgingClick(args: {
    point?: { x?: unknown };
    series?: { name?: string };
  }): void {
    const track = String(args.point?.x ?? '').trim();
    if (track) {
      this.workspace.setTrack(track);
    }
    const seriesName = String(args.series?.name ?? '');
    if (seriesName === 'Blocked') {
      this.onlyOverSla.set(true);
    }
    void this.workspace.navigateWithFilter(['/work/list']);
  }

  protected openTicket(id: string): void {
    if (id) this.ticketDetail.open(id);
  }

  protected pingTarget(ticketId: string, targetName: string): void {
    void this.scorecard
      .pingHandoffRecipient(ticketId, targetName, `แจ้งเตือนการส่งต่องาน ${ticketId} เกิน SLA`)
      .then((result) => {
        if (result.ok) {
          this.notice.success(result.message || `แจ้งเตือนใบงาน ${ticketId} ถึง ${targetName}`);
        } else {
          this.notice.error(result.message || `ส่งแจ้งเตือนใบงาน ${ticketId} ไม่สำเร็จ`);
        }
      });
  }
}
