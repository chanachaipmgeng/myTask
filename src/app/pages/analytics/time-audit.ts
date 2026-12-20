import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { accuracyScatterPoints } from '../../core/dashboard-charts';
import { computeThreeWayTimeAudit } from '../../core/multi-team';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import {
  SfChartComponent,
  SfChartOptions,
  SfChartSeriesConfig,
  scatterBandSeries,
} from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-time-audit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    FilterChipsComponent,
    StatusBadgeComponent,
    SfChartComponent,
    SfGridComponent,
    SfMessageComponent,
  ],
  templateUrl: './time-audit.html',
})
export class TimeAuditPage {
  private readonly route = inject(ActivatedRoute);
  protected readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);

  protected readonly gridColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัส', width: 98, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 162 },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 130, cellType: 'person' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 84, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: ' MD' },
    { field: 'openProjectActualMd', headerText: 'ใช้จริงใน myProject', width: 96, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: ' MD' },
    { field: 'gitlabSpanMd', headerText: 'ช่วง Git', width: 110, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: ' MD' },
    { field: 'ratio', headerText: 'อัตราส่วน', width: 80, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: 'x' },
    { field: 'anomalyLabel', headerText: 'ผลตรวจ', width: 132, cellType: 'badge' },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'time-audit-grid-v4',
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    height: '380px',
    exportFileName: 'three-way-time-audit',
  });

  protected openTicket(id: string): void {
    if (id) {
      this.ticketDetail.open(id);
    }
  }

  protected readonly isMine = computed(
    () => this.route.snapshot.data['scope'] === 'mine' || effectiveRole() === 'member',
  );
  protected readonly activePersonId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );
  private readonly scopedAllTickets = computed(() => {
    const scope = { ...this.workspace.scope(), statusScope: 'all' as const };
    return filterTicketsByWorkspace(
      this.scorecard.tickets(),
      this.scorecard.people(),
      scope,
      this.workspace.activeCycle(),
    );
  });
  protected readonly myTicketIds = computed(() => {
    const selfId = this.activePersonId();
    return new Set(
      this.scopedAllTickets()
        .filter((t) => t.assigneeId === selfId)
        .map((t) => t.id),
    );
  });

  protected readonly filterType = signal<string>('ALL');
  protected readonly viewTab = signal<'table' | 'scatter'>('table');
  protected readonly report = computed(() =>
    computeThreeWayTimeAudit(
      this.scopedAllTickets(),
      this.workspace.applyToPeople(this.scorecard.roster()),
    ),
  );

  protected readonly auditStats = computed(() => {
    const rows = this.scopedRows();
    return {
      total: rows.length,
      missing: this.rowsOfKind(rows, 'MISSING').length,
      ghost: this.rowsOfKind(rows, 'GHOST').length,
      overrun: this.rowsOfKind(rows, 'OVERRUN').length,
    };
  });

  /** Shared predicate for the KPI cards, filter chips and drill lists (count === list length). */
  private rowsOfKind<R extends { anomalyType: string }>(rows: readonly R[], kind: string): R[] {
    if (kind === 'MISSING') return rows.filter((r) => r.anomalyType === 'MISSING_TIME');
    if (kind === 'GHOST') return rows.filter((r) => r.anomalyType === 'GHOST_PROGRESS');
    if (kind === 'OVERRUN') {
      return rows.filter((r) => r.anomalyType === 'OUTLIER' || r.anomalyType === 'TIME_MISMATCH');
    }
    return [...rows];
  }

  /** KPI card click → the tickets that card counts. */
  protected openAuditKpi(kind: 'ALL' | 'MISSING' | 'GHOST' | 'OVERRUN'): void {
    const titles: Record<typeof kind, string> = {
      ALL: 'ใบงานที่ตรวจสอบ',
      MISSING: 'ลืมลงเวลา Actual',
      GHOST: 'กำลังทำแต่ไม่มี MR/Commit',
      OVERRUN: 'เกิน 1.5x / เวลาคลาดเคลื่อน',
    };
    const byId = new Map(this.scopedAllTickets().map((t) => [t.id, t] as const));
    const tickets = this.rowsOfKind(this.scopedRows(), kind)
      .map((r) => byId.get(r.ticketId))
      .filter((t): t is NonNullable<typeof t> => !!t);
    this.chartDrill.openTickets(titles[kind], tickets, { emptyText: 'ไม่มีใบงานในกลุ่มนี้' });
  }

  protected readonly viewTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'table', label: 'ตาราง 3 มิติ', count: this.filteredRows().length },
    { id: 'scatter', label: 'กราฟ Scatter' },
  ]);

  protected setViewTab(id: string): void {
    this.viewTab.set(id === 'scatter' ? 'scatter' : 'table');
  }

  protected readonly scopedRows = computed(() => {
    const rows = this.report().rows;
    if (!this.isMine()) {
      return rows;
    }
    const mine = this.myTicketIds();
    return rows.filter((r) => mine.has(r.ticketId));
  });

  protected readonly anomalyToneMap: Record<string, BadgeTone> = {
    OK: 'secondary',
    OUTLIER: 'danger',
    MISSING_TIME: 'danger',
    GHOST_PROGRESS: 'warning',
    TIME_MISMATCH: 'warning',
  };

  protected readonly filterOptions = computed<FilterChipOption[]>(() => {
    const rows = this.scopedRows();
    return [
      { id: 'ALL', label: 'ทั้งหมด', count: rows.length },
      { id: 'MISSING', label: 'ลืมลงเวลา Actual', count: this.rowsOfKind(rows, 'MISSING').length },
      { id: 'GHOST', label: 'กำลังทำแต่ไม่มี MR/Commit', count: this.rowsOfKind(rows, 'GHOST').length },
      { id: 'OVERRUN', label: 'เกิน 1.5x / เวลาคลาดเคลื่อน', count: this.rowsOfKind(rows, 'OVERRUN').length },
    ];
  });

  protected readonly filteredRows = computed(() => this.rowsOfKind(this.scopedRows(), this.filterType()));

  protected setFilter(type: string): void {
    this.filterType.set(type);
  }

  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly scatterPoints = computed(() => {
    const ids = new Set(this.filteredRows().map((row) => row.ticketId));
    return accuracyScatterPoints(this.scorecard.tickets().filter((ticket) => ids.has(ticket.id)));
  });
  protected readonly scatterXAxis = {
    valueType: 'Double' as const,
    title: 'Estimate (MD)',
    minimum: 0,
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorGridLines: { width: 1, dashArray: '4,4' },
  };
  protected readonly scatterYAxis = computed(() => {
    const peak = this.scatterPoints().reduce((max, point) => Math.max(max, point.ratio), 0);
    return {
      title: 'อัตราส่วนสุทธิ',
      minimum: 0,
      maximum: Math.max(2.5, Math.ceil(peak * 2) / 2),
      titleStyle: this.axisFont,
      labelStyle: this.axisFont,
      majorGridLines: { width: 1, dashArray: '4,4' },
      stripLines: [
        {
          start: 1,
          size: 2,
          sizeType: 'Pixel' as const,
          color: '#64748b',
          dashArray: '6,4',
          text: 'อัตราส่วน 1.0',
          horizontalAlignment: 'End' as const,
          textStyle: { color: '#64748b', size: '11px' },
        },
      ],
    };
  });
  protected readonly scatterSeries = computed<SfChartSeriesConfig[]>(() =>
    scatterBandSeries(this.scatterPoints()),
  );
  protected readonly scatterOptions: SfChartOptions = {
    height: '320px',
    exportable: true,
    fullscreenable: true,
    enableAnimation: true,
    legend: { visible: true, position: 'Top', textStyle: this.axisFont },
    tooltip: { enable: true, shared: false, header: '', format: '${point.tooltip}' },
  };

  /** Scatter dot click → that ticket plus any ticket drawn on the same spot (same estimate & ratio). */
  protected onScatterPointClick(args: ChartPointArgs): void {
    const series = this.scatterSeries()[chartSeriesIndex(args)];
    const points = (series?.dataSource ?? []) as ReturnType<typeof accuracyScatterPoints>;
    const point = points[chartPointIndex(args)];
    if (!point) return;
    const ids = new Set(
      points.filter((p) => p.estimateMd === point.estimateMd && p.ratio === point.ratio).map((p) => p.ticketId),
    );
    const tickets = this.scorecard.tickets().filter((t) => ids.has(t.id));
    this.chartDrill.openTickets(`ใบงาน Est ${point.estimateMd} MD · อัตราส่วน ${point.ratio}×`, tickets, {
      note: point.bandLabel,
    });
  }

  protected async rerunAudit(): Promise<void> {
    this.notice.info('กำลังโหลดข้อมูลล่าสุดแล้วคำนวณเวลา 3 ทางใหม่...');
    const ok = await this.scorecard.reloadFromApi();
    if (ok) {
      this.notice.success('โหลดข้อมูลล่าสุดแล้วคำนวณใหม่เรียบร้อย');
    } else {
      this.notice.error('โหลดข้อมูลล่าสุดไม่สำเร็จ — ตัวเลขด้านล่างยังเป็นชุดเดิม');
    }
  }
}
