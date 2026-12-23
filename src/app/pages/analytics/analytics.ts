import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageCrumb, pageName } from '../../core/page-name';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { AnalyticsReport, buildAnalyticsReport } from '../../core/analytics';
import { ApiClient } from '../../core/api-client';
import { Ticket } from '../../core/models';
import { canOpen } from '../../core/route-access';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import { KpiStatCardComponent } from '../../shared/kpi-stat-card/kpi-stat-card';
import {
  FilterChipOption,
  FilterChipsComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  ClosedDataNoticeComponent,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';

@Component({
  selector: 'app-analytics',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    SfButtonComponent,
    FilterChipsComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    KpiStatCardComponent,
    RouterLink,
    SfChartComponent,
    SfGridComponent,
    SfMessageComponent,
    NgTemplateOutlet,
  ],
  templateUrl: './analytics.html',
})
export class AnalyticsPage {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  protected readonly canSetUpSync = computed(() => canOpen('/integrations'));
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed this year: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());
  private readonly api = inject(ApiClient, { optional: true });
  private readonly notice = inject(ShellNotice);
  protected readonly theme = inject(ThemeService);
  private readonly chartDrill = inject(ChartDrillService);

  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelIntersectAction: 'Rotate45' as const,
    labelStyle: this.axisFont,
  };
  protected readonly countAxis = {
    minimum: 0,
    title: 'จำนวน / รอบ',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };

  protected readonly analyticsTab = signal('hygiene');
  protected readonly analyticsTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'hygiene', label: 'ข้อมูลซิงก์และค่าผิดปกติ', count: this.hygieneRows().length },
    { id: 'risks', label: 'งานเสี่ยงหลุดแผน', count: this.highRiskCount() },
    { id: 'coaching', label: 'โค้ชรายคน', count: this.report().coachingInsights.length },
    { id: 'bottlenecks', label: 'จุดติดขัดโมดูล' },
  ]);
  protected setAnalyticsTab(id: string): void {
    if (id === 'hygiene' || id === 'risks' || id === 'coaching' || id === 'bottlenecks') {
      this.analyticsTab.set(id);
    }
  }

  protected readonly hygieneColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัส', width: 112, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน / โมดูล', width: 200 },
    { field: 'trackLabel', headerText: 'สายงาน', width: 108, cellType: 'badge' },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 165, cellType: 'person' },
    { field: 'severity', headerText: 'ระดับ', width: 115, cellType: 'badge' },
    { field: 'issueTypeLabel', headerText: 'ชนิดประเด็น', width: 155, cellType: 'badge' },
    { field: 'detail', headerText: 'รายละเอียดที่ตรวจพบ', width: 280 },
  ];
  /** Thai labels for hygiene issue codes (codes stay as-is for export/API). */
  private static readonly ISSUE_TYPE_LABELS: Record<string, string> = {
    'missing-mr-link': 'ไม่มีลิงก์ MR',
    'missing-first-due': 'ไม่มีวันส่งแรก',
    'missing-story-points': 'ไม่มี Story Point',
    'unassigned-active': 'กำลังทำแต่ไม่มีผู้รับ',
    'actual-md-outlier': 'MD จริงผิดปกติ',
    'bug-missing-cause': 'บั๊กไม่ระบุสาเหตุ',
  };
  protected readonly hygieneRows = computed(() => {
    const severityRank: Record<string, number> = { High: 3, Medium: 2, Low: 1 };
    const grouped = new Map<
      string,
      {
        ticketId: string;
        title: string;
        trackLabel: string;
        assignee: string;
        severity: 'High' | 'Medium' | 'Low';
        labels: Set<string>;
        details: Set<string>;
        base: AnalyticsReport['syncHygiene']['issues'][number];
      }
    >();
    for (const issue of this.report().syncHygiene.issues) {
      const cleanedDetail = String(issue.detail ?? '')
        .replace(/Actual\/Estimate/g, 'ใช้จริงเทียบประมาณการ')
        .replace(/\(Z-Score [^)]+\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      const label = AnalyticsPage.ISSUE_TYPE_LABELS[issue.issueType] ?? issue.issueType;
      const existing = grouped.get(issue.ticketId);
      if (!existing) {
        grouped.set(issue.ticketId, {
          ticketId: issue.ticketId,
          title: issue.title,
          trackLabel: issue.trackLabel,
          assignee: issue.assignee,
          severity: issue.severity,
          labels: new Set([label]),
          details: cleanedDetail ? new Set([cleanedDetail]) : new Set(),
          base: issue,
        });
      } else {
        existing.labels.add(label);
        if (cleanedDetail) existing.details.add(cleanedDetail);
        if ((severityRank[issue.severity] ?? 0) > (severityRank[existing.severity] ?? 0)) {
          existing.severity = issue.severity;
        }
      }
    }
    return [...grouped.values()].map((g) => ({
      ...g.base,
      severity: g.severity,
      issueTypeLabel: [...g.labels].join(', '),
      detail: [...g.details].join(' · '),
    }));
  });
  protected readonly hygieneGridOptions: SfGridOptions = listGridOptions({
    id: 'hygiene-issues-grid-v4',
    height: 'auto',
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'sync-hygiene-issues',
  });

  protected readonly riskColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัส', width: 102, cellType: 'ticket-link' },
    { field: 'title', headerText: 'เรื่อง', width: 185 },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 145, cellType: 'person' },
    { field: 'status', headerText: 'สถานะ', width: 120, cellType: 'badge' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 76, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 76, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'riskScore', headerText: 'ความเสี่ยง', width: 80, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'riskLevel', headerText: 'ความเสี่ยง', width: 112, cellType: 'badge' },
    { field: 'reasonsText', headerText: 'สาเหตุความเสี่ยง', width: 230 },
  ];
  protected readonly riskGridOptions: SfGridOptions = listGridOptions({
    id: 'delivery-risk-grid-v3',
    height: '360',
    excelExport: true,
    exportFileName: 'delivery-risks',
  });

  protected readonly coachingColumns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 160 },
    { field: 'trackLabel', headerText: 'สายงาน', width: 95 },
    { field: 'developmentIndex', headerText: 'ดัชนี', width: 80, textAlign: 'Right', format: 'N1' },
    { field: 'trendSlope', headerText: 'แนวโน้ม', width: 82, textAlign: 'Right', format: 'N2' },
    { field: 'trendLabel', headerText: 'แนวโน้ม', width: 155 },
    { field: 'onTimePct', headerText: 'ตรงเวลา %', width: 98, textAlign: 'Right', format: 'N1' },
    { field: 'estimationAccuracyPct', headerText: 'แม่น %', width: 88, textAlign: 'Right', format: 'N1' },
    { field: 'firstPassPct', headerText: 'ผ่านแรก %', width: 98, textAlign: 'Right', format: 'N1' },
    { field: 'strengthNote', headerText: 'จุดแข็งที่พบ', width: 200 },
    { field: 'coachingFocus', headerText: 'คำแนะนำโค้ช (1-on-1)', width: 260 },
  ];
  protected readonly coachingGridOptions: SfGridOptions = listGridOptions({
    id: 'coaching-insights-grid-v3',
    height: '400',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'coaching-insights',
  });

  private readonly bottleneckTop = computed(() => this.report().bottlenecks.modules.slice(0, 10));

  protected readonly bottleneckSeries = computed<SfChartSeriesConfig[]>(() => {
    const mods = this.bottleneckTop().map((m) => ({
      ...m,
      shortModule: m.module.length > 18 ? `${m.module.slice(0, 16)}…` : m.module,
    }));
    return [
      { type: 'Column', dataSource: mods, xName: 'shortModule', yName: 'avgReviewRounds', name: 'รอบรีวิวเฉลี่ย', fill: '#7c3aed', columnWidth: 0.45, cornerRadius: { topLeft: 4, topRight: 4 } },
      { type: 'Column', dataSource: mods, xName: 'shortModule', yName: 'reopenTotal', name: 'จำนวน Reopen รวม', fill: '#e11d48', columnWidth: 0.45, cornerRadius: { topLeft: 4, topRight: 4 } },
    ];
  });
  protected readonly bottleneckChartOptions: SfChartOptions = {
    height: '320px',
    margin: { top: 18, right: 16, bottom: 16, left: 8 },
    exportable: true,
    fullscreenable: true,
    exportFileName: 'bottleneck-modules',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: { enable: true, shared: true, enableMarker: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b>' },
  };

  protected readonly bottleneckColumns: SfGridColumn[] = [
    { field: 'module', headerText: 'โมดูล / ระบบงาน', width: 210 },
    { field: 'ticketCount', headerText: 'จำนวนใบงาน', width: 115, textAlign: 'Right' },
    { field: 'avgReviewRounds', headerText: 'รอบรีวิวเฉลี่ย', width: 120, textAlign: 'Right', format: 'N2' },
    { field: 'reopenTotal', headerText: 'ตีกลับรวม', width: 115, textAlign: 'Right' },
    { field: 'avgRatio', headerText: 'ใช้จริง/ประมาณ เฉลี่ย', width: 135, textAlign: 'Right', format: 'N2' },
    { field: 'slipRatePct', headerText: 'หลุดสัปดาห์ %', width: 130, textAlign: 'Right', format: 'N1' },
  ];
  protected readonly bottleneckGridOptions: SfGridOptions = listGridOptions({
    id: 'bottleneck-module-grid-v2',
    height: '260',
    excelExport: true,
    exportFileName: 'bottleneck-modules',
  });

  protected readonly running = signal(false);
  protected readonly message = signal('');
  protected readonly remoteReport = signal<AnalyticsReport | null>(null);

  private readonly scopedRoster = computed(() => this.workspace.applyToPeople(this.scorecard.roster()));
  private readonly scopedTickets = computed(() => {
    const scope = { ...this.workspace.scope(), statusScope: 'all' as const };
    return filterTicketsByWorkspace(
      this.closedSource.tickets(),
      this.scorecard.people(),
      scope,
      this.workspace.activeCycle(),
    );
  });

  protected readonly report = computed<AnalyticsReport>(() => {
    const remote = this.remoteReport();
    const hasFilter =
      Boolean(this.workspace.teamId()) ||
      this.workspace.track() !== 'All' ||
      this.workspace.personIds().length > 0 ||
      Boolean(this.workspace.opProject()) ||
      Boolean(this.workspace.cycleId()) ||
      Boolean(this.workspace.fromDate()) ||
      Boolean(this.workspace.toDate()) ||
      this.workspace.yearCe() != null;
    if (remote && !hasFilter) {
      return remote;
    }
    return buildAnalyticsReport(this.scopedRoster(), this.scopedTickets(), 'typescript-fallback', {
      leaves: this.scorecard.leaves(),
    });
  });

  /** Open tickets rated «สูงมาก» — shared by the KPI card count and its drill list. */
  private readonly highRiskItems = computed(() =>
    this.report().deliveryRisks.filter((r) => r.riskLevel === 'สูงมาก'),
  );
  protected readonly highRiskCount = computed(() => this.highRiskItems().length);

  /** Statistical outliers (actual/estimate far above normal) — one issue per ticket. */
  private readonly outlierIssues = computed(() =>
    this.report().syncHygiene.issues.filter((i) => i.issueType === 'actual-md-outlier'),
  );
  protected readonly outlierCount = computed(() => this.outlierIssues().length);

  private ticketsByIds(ids: readonly string[]): Ticket[] {
    const byId = new Map(this.closedSource.tickets().map((t) => [t.id, t] as const));
    return ids.map((id) => byId.get(id)).filter((t): t is Ticket => !!t);
  }

  /** «ค่าผิดปกติทางสถิติ» KPI → the outlier tickets it counts. */
  protected openOutliers(): void {
    this.chartDrill.openTickets(
      'ค่าผิดปกติทางสถิติ',
      this.ticketsByIds(this.outlierIssues().map((i) => i.ticketId)),
      { note: 'ใช้เวลาจริงห่างจากค่าปกติของขนาดงานมาก', emptyText: 'ไม่พบค่าผิดปกติ' },
    );
  }

  /** «ใบเปิดเสี่ยงหลุดแผน» KPI → the high-risk open tickets it counts. */
  protected openHighRisks(): void {
    this.chartDrill.openTickets(
      'ใบเปิดเสี่ยงหลุดแผน (สูงมาก)',
      this.ticketsByIds(this.highRiskItems().map((r) => r.ticketId)),
      { emptyText: 'ไม่มีใบเปิดที่เสี่ยงสูงมาก' },
    );
  }

  protected readonly riskFilter = signal<'HIGH' | 'MED_PLUS' | 'ALL'>('HIGH');
  protected readonly riskFilterOptions = computed<FilterChipOption[]>(() => {
    const all = this.report().deliveryRisks;
    return [
      { id: 'HIGH', label: 'ความเสี่ยงสูงมาก', count: all.filter((r) => r.riskLevel === 'สูงมาก').length },
      { id: 'MED_PLUS', label: 'ปานกลางขึ้นไป', count: all.filter((r) => r.riskLevel !== 'ต่ำ').length },
      { id: 'ALL', label: 'ทั้งหมด', count: all.length },
    ];
  });

  protected setRiskFilter(id: string): void {
    if (id === 'HIGH' || id === 'MED_PLUS' || id === 'ALL') {
      this.riskFilter.set(id);
    }
  }

  protected readonly filteredDeliveryRisks = computed(() => {
    const mode = this.riskFilter();
    return this.report()
      .deliveryRisks.filter((r) => {
        if (mode === 'HIGH') return r.riskLevel === 'สูงมาก';
        if (mode === 'MED_PLUS') return r.riskLevel !== 'ต่ำ';
        return true;
      })
      .map((r) => ({ ...r, reasonsText: r.reasons.join(' · ') }));
  });

  /** Bar click → the module's tickets (same `module || 'ทั่วไป'` grouping as buildAnalyticsReport). */
  protected onBottleneckPointClick(args: ChartPointArgs): void {
    const mod = this.bottleneckTop()[chartPointIndex(args)];
    if (!mod) return;
    const inModule = this.scopedTickets().filter((t) => (t.module || 'ทั่วไป') === mod.module);
    if (chartSeriesIndex(args) === 1) {
      const reopened = inModule.filter((t) => t.reopenCount > 0);
      this.chartDrill.openTickets(`ใบงานที่ถูก Reopen · ${mod.module}`, reopened, {
        note: `Reopen รวม ${mod.reopenTotal} ครั้ง`,
        emptyText: 'ไม่มีใบงานที่ถูก Reopen ในโมดูลนี้',
      });
      return;
    }
    this.chartDrill.openTickets(`ใบงานโมดูล ${mod.module}`, inModule, {
      note: `รอบรีวิวเฉลี่ย ${mod.avgReviewRounds}`,
    });
  }

  constructor() {
    void this.scorecard.whenReady().then(() => this.fetchReport());
  }

  protected async fetchReport(): Promise<void> {
    if (!this.api || !this.scorecard.usingApi()) {
      return;
    }
    try {
      const res = await this.api.getAnalyticsReport();
      this.remoteReport.set(res);
    } catch {
      // Keep local reactive report
    }
  }

  protected async runPythonNow(): Promise<void> {
    this.running.set(true);
    this.message.set('');
    try {
      if (this.api && this.scorecard.usingApi()) {
        const res = await this.api.runAnalytics();
        this.remoteReport.set(res);
        const text = `รันวิเคราะห์ด้วย ${res.engine === 'python' ? 'Python Engine' : 'TypeScript Engine'} สำเร็จ · ความพร้อมข้อมูล ${res.syncHygiene.readinessScore}%`;
        this.message.set(text);
        this.notice.success(text);
      } else {
        const local = buildAnalyticsReport(this.scopedRoster(), this.scopedTickets(), 'typescript-fallback', {
      leaves: this.scorecard.leaves(),
    });
        this.remoteReport.set(local);
        const text = `คำนวณวิเคราะห์ชุดข้อมูลปัจจุบันแล้ว · ความพร้อมข้อมูล ${local.syncHygiene.readinessScore}% (พบ ${local.syncHygiene.issueCount} รายการต้องตรวจสอบ)`;
        this.message.set(text);
        this.notice.success(text);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'รันวิเคราะห์ข้อมูลไม่สำเร็จ';
      this.message.set(msg);
      this.notice.error(msg, 'วิเคราะห์ข้อมูลไม่สำเร็จ');
    } finally {
      this.running.set(false);
    }
  }
}
