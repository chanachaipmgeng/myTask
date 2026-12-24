import { hasMrData } from '../../../../shared/domain/mr-data';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { pageCrumb, pageName } from '../../core/page-name';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SyncHygieneIssue, buildBottlenecks, buildSyncHygiene } from '../../core/analytics';
import { Ticket } from '../../core/models';
import { canOpen } from '../../core/route-access';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../core/chart-drill.service';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import { decodeHtmlEntities } from '../../../../shared/domain/text';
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
    { id: 'hygiene', label: 'ข้อมูลไม่ครบและค่าผิดปกติ', count: this.hygieneRows().length },
    { id: 'bottlenecks', label: 'จุดติดขัดโมดูล' },
  ]);
  protected setAnalyticsTab(id: string): void {
    if (id === 'hygiene' || id === 'bottlenecks') {
      this.analyticsTab.set(id);
    }
  }

  protected readonly hygieneColumns: SfGridColumn[] = [
    { field: 'ticketId', headerText: 'รหัส', width: 98, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน / โมดูล', width: 185 },
    { field: 'trackLabel', headerText: 'สายงาน', width: 108, visible: false, cellType: 'badge' },
    { field: 'assignee', headerText: 'ผู้รับผิดชอบ', width: 135, cellType: 'person' },
    { field: 'severity', headerText: 'ระดับ', width: 90, cellType: 'badge' },
    { field: 'issueTypeLabel', headerText: 'ชนิดประเด็น', width: 135, cellType: 'badge' },
    { field: 'detail', headerText: 'รายละเอียดที่ตรวจพบ', width: 260 },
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
        base: SyncHygieneIssue;
      }
    >();
    for (const issue of this.hygiene().issues) {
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
          title: decodeHtmlEntities(issue.title),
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
    id: 'hygiene-issues-grid-v5',
    height: 'auto',
    filtering: 'Excel',
    columnChooser: true,
    excelExport: true,
    csvExport: true,
    exportFileName: 'sync-hygiene-issues',
  });

  private readonly bottleneckTop = computed(() => this.bottlenecks().modules.slice(0, 10));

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

  protected readonly hasMr = computed(() => hasMrData(this.scorecard.tickets()));
  protected readonly hygiene = computed(() => buildSyncHygiene(this.scopedRoster(), this.scopedTickets()));
  protected readonly bottlenecks = computed(() => buildBottlenecks(this.scopedTickets()));

  /** Statistical outliers (actual/estimate far above normal) — one issue per ticket. */
  private readonly outlierIssues = computed(() =>
    this.hygiene().issues.filter((i) => i.issueType === 'actual-md-outlier'),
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

  /** Bar click → the module's tickets (same `module || 'ทั่วไป'` grouping as buildBottlenecks). */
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

  protected readonly reloading = signal(false);

  protected async recalculate(): Promise<void> {
    this.reloading.set(true);
    const ok = await this.scorecard.reloadFromApi();
    this.reloading.set(false);
    if (ok) this.notice.success('โหลดข้อมูลล่าสุดแล้วคำนวณใหม่เรียบร้อย');
    else this.notice.error('โหลดข้อมูลล่าสุดไม่สำเร็จ ตัวเลขบนหน้าจอยังเป็นชุดเดิม');
  }
}
