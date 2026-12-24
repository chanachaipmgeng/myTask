import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageCrumb, pageName } from '../../core/page-name';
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
import { decodeHtmlEntities } from '../../../../shared/domain/text';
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
  ClosedDataNoticeComponent,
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
    ClosedDataNoticeComponent,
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
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  private readonly route = inject(ActivatedRoute);
  protected readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() =>
    this.isMine() ? [this.activePersonId()] : this.workspace.teamPeopleIds(),
  );
  private readonly notice = inject(ShellNotice);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);

  /** The Git column and its check show once a repository is linked (some ticket has an MR). */
  protected readonly hasGit = computed(() => this.report().hasGitData);
  private readonly allColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัส', width: 94, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน', width: 150 },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 115, cellType: 'person' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 96, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: ' MD' },
    { field: 'openProjectActualMd', headerText: 'ใช้จริง (MD)', width: 130, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: ' MD' },
    { field: 'gitlabSpanMd', headerText: 'ช่วง Git', width: 100, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: ' MD' },
    { field: 'ratio', headerText: 'อัตราส่วน', width: 112, textAlign: 'Right', cellType: 'metric', format: 'N2', suffix: 'x' },
    { field: 'anomalyLabel', headerText: 'ผลตรวจ', width: 124, cellType: 'badge' },
  ];
  protected readonly gridColumns = computed(() =>
    this.hasGit() ? this.allColumns : this.allColumns.filter((column) => column.field !== 'gitlabSpanMd'),
  );

  // Saved column layouts are kept per id, so each set of columns has its own.
  protected readonly gridOptions = computed<SfGridOptions>(() =>
    listGridOptions({
      id: this.hasGit() ? 'time-audit-grid-v7-git' : 'time-audit-grid-v7',
      filtering: 'Excel',
      columnChooser: true,
      excelExport: true,
      csvExport: true,
      height: '380px',
      exportFileName: 'time-audit',
    }),
  );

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
      this.closedSource.tickets(),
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
  protected readonly viewTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'table', label: 'ตาราง', count: this.filteredRows().length },
    { id: 'scatter', label: 'กราฟความแม่น' },
  ]);

  protected setViewTab(id: string): void {
    this.viewTab.set(id === 'scatter' ? 'scatter' : 'table');
  }

  protected readonly scopedRows = computed(() => {
    const rows = this.report().rows.map((r) => ({ ...r, title: decodeHtmlEntities(r.title) }));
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

  protected readonly filteredRows = computed(() => this.rowsOfKind(this.scopedRows(), this.filterType()));

  protected setFilter(type: string): void {
    this.filterType.set(type);
  }

  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly scatterPoints = computed(() => {
    const ids = new Set(this.filteredRows().map((row) => row.ticketId));
    return accuracyScatterPoints(this.closedSource.tickets().filter((ticket) => ids.has(ticket.id)));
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
    const tickets = this.closedSource.tickets().filter((t) => ids.has(t.id));
    this.chartDrill.openTickets(`ใบงาน Est ${point.estimateMd} MD · อัตราส่วน ${point.ratio}×`, tickets, {
      note: point.bandLabel,
    });
  }

  protected async rerunAudit(): Promise<void> {
    this.notice.info('กำลังโหลดข้อมูลล่าสุดแล้วคำนวณใหม่...');
    const ok = await this.scorecard.reloadFromApi();
    if (ok) {
      this.notice.success('โหลดข้อมูลล่าสุดแล้วคำนวณใหม่เรียบร้อย');
    } else {
      this.notice.error('โหลดข้อมูลล่าสุดไม่สำเร็จ — ตัวเลขด้านล่างยังเป็นชุดเดิม');
    }
  }
}
