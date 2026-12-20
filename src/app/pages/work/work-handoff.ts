import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { type StageAgingStage, computeHandoffSlaSummary, isBlockedTicket, stageAgingTickets } from '../../../../shared/domain/multi-team';
import { workflowStatusOf } from '../../../../shared/domain/workflow';
import { trackDisplayLabel } from '../../../../shared/domain/models';
import { CHART_DRILL_ROW_CAP, ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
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
  KpiStatCardComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  TicketBrowseBarComponent,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

import { TicketAssigneeComponent } from '../../shared/ui/ticket-assignee/ticket-assignee';

@Component({
  selector: 'app-work-handoff',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TicketAssigneeComponent,
    SfButtonComponent,
    KpiStatCardComponent,
    PageWorkspaceComponent,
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
  private readonly chartDrill = inject(ChartDrillService);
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
    { id: 'tickets', label: 'ใบงานกำลังทำ → ตรวจ (SLA)', count: this.filteredTickets().length },
  ]);
  protected setHandoffTab(id: string): void {
    this.handoffTab.set(id === 'tickets' ? 'tickets' : 'overview');
  }

  /** Who the ping goes to depends on the stage the card waits in (reviewerOrQa is the MR reviewer only in Code Review). */
  protected pingLabel(status: string): string {
    if (status === 'Code Review') return 'Ping ผู้ตรวจ MR';
    if (status === 'Ready for QA' || status === 'In QA') return 'Ping QA';
    return 'Ping ผู้รับช่วง';
  }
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
  private readonly reportTickets = computed(() => {
    const query = this.browseQuery();
    return browseTeamClashes(query, this.workspace.teamId())
      ? []
      : filterTicketsForBrowse(this.baseTickets(), this.scorecard.people(), query);
  });

  protected readonly report = computed(() =>
    computeHandoffSlaSummary(this.reportTickets(), this.scorecard.stageLogs(), this.scorecard.people()),
  );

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
    title: 'ชั่วโมงค้างเฉลี่ยต่อใบ (ชม./ใบ)',
    lineStyle: { width: 0 },
    majorTickLines: { width: 0 },
  };

  protected readonly stageAgingAvgData = computed(() => {
    const countsByTrack = new Map<string, number>();
    for (const t of this.report().tickets) {
      const key = trackDisplayLabel(t.ownerTrack as any);
      countsByTrack.set(key, (countsByTrack.get(key) ?? 0) + 1);
    }
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return this.stageAgingData().map((row) => {
      const count = Math.max(1, countsByTrack.get(row.track) ?? 1);
      return {
        ...row,
        inProgressHours: r1(row.inProgressHours / count),
        reviewHours: r1(row.reviewHours / count),
        qaHours: r1(row.qaHours / count),
        blockedHours: r1(row.blockedHours / count),
      };
    });
  });

  protected readonly stageAgingSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.stageAgingAvgData();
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
    tooltip: { enable: true, shared: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b> ชม./ใบ' },
  };

  protected readonly expandedBlockers = signal<ReadonlySet<string>>(new Set());
  protected toggleBlockerExpand(id: string): void {
    this.expandedBlockers.update((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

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

  /** คลิกแท่ง Stage Aging → ใบงานที่รวมเป็นชั่วโมงของสาย × สถานะนั้น (ชุดเดียวกับกราฟ) */
  protected onStageAgingClick(args: ChartPointArgs): void {
    const row = this.stageAgingData()[chartPointIndex(args)];
    const stages: { stage: StageAgingStage; label: string }[] = [
      { stage: 'inProgress', label: 'กำลังทำ' },
      { stage: 'review', label: 'ตรวจโค้ด' },
      { stage: 'qa', label: 'กำลังตรวจ QA' },
      { stage: 'blocked', label: 'ติดบล็อก' },
    ];
    const seg = stages[chartSeriesIndex(args)];
    if (!row || !seg) return;
    const items = stageAgingTickets(
      this.reportTickets(),
      this.scorecard.stageLogs(),
      this.scorecard.people(),
      row.track,
      seg.stage,
    );
    const people = this.scorecard.peopleById();
    const total = Math.round(items.reduce((sum, item) => sum + item.hours, 0) * 10) / 10;
    const shown = items.slice(0, CHART_DRILL_ROW_CAP);
    const parts = [`${items.length.toLocaleString('th-TH')} ใบ`, `รวม ${total} ชม.`];
    if (shown.length < items.length) parts.push(`แสดง ${shown.length} ใบแรก`);
    this.chartDrill.open({
      title: `สาย ${row.track} · ${seg.label}`,
      subtitle: parts.join(' · '),
      rows: shown.map(({ ticket, hours }) => ({
        key: ticket.id,
        ticketId: ticket.id,
        title: ticket.title || ticket.module || ticket.id,
        meta: `${ticket.assigneeId ? people.get(ticket.assigneeId)?.nickname || ticket.assigneeId : 'ยังไม่มอบหมาย'} · ${workflowStatusOf(ticket)}`,
        personId: ticket.assigneeId || undefined,
        personName: ticket.assigneeId ? people.get(ticket.assigneeId)?.nickname || ticket.assigneeId : 'ยังไม่ระบุ',
        value: `${Math.round(hours * 10) / 10} ชม.`,
      })),
    });
  }

  /** KPI cards → the same tickets `computeHandoffSlaSummary` counts for each card. */
  protected openKpiTickets(kind: 'review' | 'qa' | 'blocked'): void {
    const tickets = this.reportTickets();
    if (kind === 'review') {
      this.chartDrill.openTickets(
        'ใบที่รอ Code Review',
        tickets.filter((t) => workflowStatusOf(t) === 'Code Review'),
        { emptyText: 'ไม่มีใบที่รอ Code Review' },
      );
    } else if (kind === 'qa') {
      this.chartDrill.openTickets(
        'ใบที่รอตรวจ QA (Ready for QA / In QA)',
        tickets.filter((t) => {
          const status = workflowStatusOf(t);
          return status === 'Ready for QA' || status === 'In QA';
        }),
        { emptyText: 'ไม่มีใบที่รอตรวจ QA' },
      );
    } else {
      this.chartDrill.openTickets(
        'ใบที่ติด Blocker',
        tickets.filter((t) => !t.closed && isBlockedTicket(t)),
        { emptyText: 'ไม่มีใบติด Blocker' },
      );
    }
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
