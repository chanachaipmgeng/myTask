import { WORKFLOW_STATUS_LABEL_TH, workflowStatusLabel } from '../../../../shared/domain/project-work';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { type StageAgingStage, computeHandoffSlaSummary, isBlockedTicket, stageAgingTickets } from '../../../../shared/domain/multi-team';
import { workflowStatusOf } from '../../../../shared/domain/workflow';
import { CHART_DRILL_ROW_CAP, ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { buildDeliveryRisks } from '../../core/analytics';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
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
import { AssigneeChangeService } from '../../core/assignee-change.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  AssigneeButtonComponent,
  BadgeTone,
  ClosedDataNoticeComponent,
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
import { DeliveryRiskTableComponent } from './delivery-risk-table';

@Component({
  selector: 'app-work-handoff',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    ClosedDataNoticeComponent,
    DeliveryRiskTableComponent,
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
  protected readonly statusLabel = workflowStatusLabel;
  protected readonly scorecard = inject(ScorecardService);
  protected readonly theme = inject(ThemeService);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  protected readonly assigneeChange = inject(AssigneeChangeService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly browse = inject(TicketBrowseState);
  /** App tickets plus every ticket closed this year, so the「เสร็จ」chip counts what the other work pages count. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());

  protected readonly role = effectiveRole;
  protected readonly onlyOverSla = signal<boolean>(false);
  protected readonly handoffTab = signal<'overview' | 'tickets' | 'risks'>('overview');
  protected readonly agingTrackCount = computed(
    () =>
      this.stageAgingData().filter((row) =>
        [row.inProgressDays, row.reviewDays, row.qaDays, row.blockedDays].some((days) => days !== null),
      ).length,
  );
  protected readonly handoffTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'overview', label: 'อายุงานตามสาย', count: this.agingTrackCount() },
    { id: 'tickets', label: 'ใบงานกำลังทำ → ตรวจ (SLA)', count: this.filteredTickets().length },
    { id: 'risks', label: 'งานเสี่ยงหลุดแผน', count: this.risks().filter((r) => r.riskLevel === 'สูงมาก').length },
  ]);
  /** Open tickets of the people on screen by how likely they are to slip. */
  protected readonly risks = computed(() => buildDeliveryRisks(this.scorecard.roster(), this.peopleTickets()));
  protected setHandoffTab(id: string): void {
    this.handoffTab.set(id === 'tickets' || id === 'risks' ? id : 'overview');
  }

  /** Who the ping goes to depends on the stage the card waits in (reviewerOrQa is the MR reviewer only in Code Review). */
  protected pingLabel(status: string): string {
    if (status === 'Code Review') return 'Ping ผู้ตรวจ MR';
    if (status === 'Ready for QA' || status === 'In QA') return 'Ping QA';
    return 'Ping ผู้รับช่วง';
  }
  /** «อยู่ในกรอบ» is only said when every waiting ticket has a date to judge by. */
  protected slaHint(overdue: number, undated: number): string {
    const parts: string[] = [];
    if (overdue > 0) parts.push(`เกิน SLA ${overdue} ใบ`);
    if (undated > 0) parts.push(`ไม่มีวันเข้าสถานะ ${undated} ใบ`);
    return parts.join(' · ') || 'อยู่ในกรอบ SLA';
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
      this.closedSource.tickets(),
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
    title: 'วัน (ค่ากลางต่อใบ)',
    minimum: 0,
    lineStyle: { width: 0 },
    majorTickLines: { width: 0 },
  };

  protected readonly stageAgingSubtitle = computed(() => {
    const undated = this.stageAgingData().reduce((sum, row) => sum + row.undated, 0);
    const left = undated > 0 ? ` · อีก ${undated.toLocaleString('th-TH')} ใบไม่มีวันเข้าสถานะ จึงไม่อยู่ในกราฟ` : '';
    return `ใบที่ยังเปิดอยู่ค้างในสถานะนั้นมากี่วัน นับจากวันที่เข้าสถานะ ใช้ค่ากลางเพื่อไม่ให้ใบเก่าใบเดียวดึงทั้งสาย${left} · กดที่กราฟเพื่อดูใบงาน`;
  });

  protected readonly stageAgingSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.stageAgingData();
    const bar = { type: 'Bar' as const, dataSource: data, xName: 'track', columnWidth: 0.75 };
    return [
      { ...bar, yName: 'inProgressDays', name: 'กำลังทำ', fill: '#2746b3' },
      { ...bar, yName: 'reviewDays', name: 'ตรวจโค้ด', fill: '#7c3aed' },
      { ...bar, yName: 'qaDays', name: 'รอ/กำลังตรวจ QA', fill: '#0284c7' },
      { ...bar, yName: 'blockedDays', name: 'ติดบล็อก', fill: '#e11d48' },
    ];
  });

  protected readonly stageAgingOptions: SfChartOptions = {
    height: '340px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'stage-aging-by-track',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center' },
    tooltip: { enable: true, shared: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b> วัน' },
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
    { field: 'status', headerText: 'สถานะค้าง', width: 140, textAlign: 'Left', filterLabels: WORKFLOW_STATUS_LABEL_TH },
    { field: 'title', headerText: 'ชื่องาน / รายละเอียด', width: 190, textAlign: 'Left' },
    { field: 'owner', headerText: 'เจ้าของงานหลัก', width: 150, textAlign: 'Left', cellType: 'person' },
    { field: 'ownerTrack', headerText: 'สายเจ้าของ', width: 105, visible: false, cellType: 'badge' },
    { field: 'reviewerOrQa', headerText: 'ผู้ตรวจ/ผู้รับช่วง', width: 150, textAlign: 'Left', cellType: 'person' },
    { field: 'waitDays', headerText: 'ค้างมาแล้ว', width: 115, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'slaHours', headerText: 'เกณฑ์ SLA', width: 125, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'action', headerText: 'การจัดการ', width: 150, textAlign: 'Center' },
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
      id: 'work-handoff-grid-v4',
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

  /** คลิกแท่งอายุงานค้าง → ใบงานของสาย × สถานะนั้น (ชุดเดียวกับที่กราฟนับ) */
  protected onStageAgingClick(args: ChartPointArgs): void {
    const row = this.stageAgingData()[chartPointIndex(args)];
    const stages: { stage: StageAgingStage; label: string }[] = [
      { stage: 'inProgress', label: 'กำลังทำ' },
      { stage: 'review', label: 'ตรวจโค้ด' },
      { stage: 'qa', label: 'รอ/กำลังตรวจ QA' },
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
    const undated = items.filter((item) => item.days === null).length;
    const shown = items.slice(0, CHART_DRILL_ROW_CAP);
    const parts = [`${items.length.toLocaleString('th-TH')} ใบ`];
    if (undated > 0) parts.push(`ไม่มีวันเข้าสถานะ ${undated.toLocaleString('th-TH')} ใบ`);
    if (shown.length < items.length) parts.push(`แสดง ${shown.length} ใบแรก`);
    this.chartDrill.open({
      title: `สาย ${row.track} · ${seg.label}`,
      subtitle: parts.join(' · '),
      rows: shown.map(({ ticket, days }) => ({
        key: ticket.id,
        ticketId: ticket.id,
        title: ticket.title || ticket.module || ticket.id,
        meta: `${ticket.assigneeId ? people.get(ticket.assigneeId)?.nickname || ticket.assigneeId : 'ยังไม่มอบหมาย'} · ${workflowStatusLabel(workflowStatusOf(ticket))}`,
        personId: ticket.assigneeId || undefined,
        personName: ticket.assigneeId ? people.get(ticket.assigneeId)?.nickname || ticket.assigneeId : 'ยังไม่ระบุ',
        value: days === null ? 'ไม่มีวันเข้าสถานะ' : `${days.toLocaleString('th-TH')} วัน`,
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
    const overSla = this.report().tickets.some((row) => row.ticketId === ticketId && row.isOverSla);
    void this.scorecard
      .pingHandoffRecipient(ticketId, targetName, `แจ้งเตือนการส่งต่องาน ${ticketId}${overSla ? ' เกิน SLA' : ''}`)
      .then((result) => {
        if (result.ok) {
          this.notice.success(result.message || `แจ้งเตือนใบงาน ${ticketId} ถึง ${targetName}`);
        } else {
          this.notice.error(result.message || `ส่งแจ้งเตือนใบงาน ${ticketId} ไม่สำเร็จ`);
        }
      });
  }
}
