import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { currentViewer, openprojectProjectCatalog } from '../../core/admin-settings';
import { projectDetailCommands } from '../../core/project-link';
import { ScorecardService } from '../../core/scorecard.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { countTicketBrowseStatuses, viewerTeamId } from '../../core/ticket-browse';
import { TicketDetailService } from '../../core/ticket-detail.service';
import {
  filterWorkTickets,
  groupOpenWorkByDueBucket,
  OVERDUE_RULE_HINT,
  overdueAgeOf,
  STALE_OVERDUE_DAYS,
  workSummaryStats,
} from '../../core/work-views';
import { ChartDrillService, ChartPointArgs, chartPointIndex } from '../../core/chart-drill.service';
import { type Ticket, trackDisplayLabel } from '../../core/models';
import { todayInBangkok, workflowStatusOf } from '../../core/workflow';
import {
  PROJECT_HEALTH_LABEL,
  ProjectHealth,
  buildProjectRollups,
} from '../../../../shared/domain/project-work';
import {
  BadgeTone,
  FilterChipOption,
  FilterChipsComponent,
  KpiAccent,
  KpiStatCardComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  TicketBrowseBarComponent,
  formatDateOnly,
  prismChartPalette,
  trackHexColor,
  wipLoadHexColor,
  workflowStageHexColor,
  workflowStatusToneMap,
  ClosedDataNoticeComponent,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { workHubBaseOptions, workHubBrowsedTickets, workHubPeopleTickets } from './work-browse';
import { WorkHubFilter } from './work-hub-filter';
import { TicketTypeChartComponent } from '../../shared/ui/ticket-type-chart/ticket-type-chart';

@Component({
  selector: 'app-work-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ClosedDataNoticeComponent,
    TicketTypeChartComponent,
    RouterLink,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageWorkspaceComponent,
    SectionCardComponent,
    TicketBrowseBarComponent,
    PersonAvatarComponent,
    SfButtonComponent,
    SfTooltipComponent,
    StatusBadgeComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfMessageComponent,
  ],
  templateUrl: './work-summary.html',
  styleUrl: './work-summary.scss',
})
export class WorkSummary {
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  /** App tickets plus every ticket closed in the last 180 days: the numbers here must not come from the capped list. */
  protected readonly closedSource = createClosedTicketsSource(() => this.workspace.teamPeopleIds());
  private readonly hub = inject(WorkHubFilter);
  protected readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  protected readonly theme = inject(ThemeService);
  protected readonly workflowStatusToneMap = workflowStatusToneMap;

  protected readonly palette = ['#4c68e5', '#3ec6e0', '#f0b429', '#7465e8', '#e35d6a', '#8fd0c6', '#94a3b8'];

  protected readonly summaryTab = signal<'buckets' | 'charts'>('buckets');
  protected readonly selectedBucket = signal<string>('');
  protected readonly projectPage = signal<number>(1);
  protected readonly projectPageSize = 6;
  protected readonly healthFilter = signal<ProjectHealth | 'all'>('all');
  protected readonly healthPage = signal(1);
  protected readonly healthPageSize = 8;

  protected readonly summaryTabOptions = computed<FilterChipOption[]>(() => [
    // ไม่ใส่ count — จำนวนใบเปิดโชว์แล้วบน KPI「เปิดอยู่」และชิปสถานะ「เปิด」
    { id: 'buckets', label: 'งานค้างตามวันส่ง' },
    { id: 'charts', label: 'กราฟสถานะ · สายงาน · งานค้าง' },
  ]);

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  protected readonly browseQuery = computed(() =>
    this.browse.snapshot(this.selfId(), viewerTeamId(this.scorecard.people(), this.selfId())),
  );

  private readonly hubOptions = computed(() => this.hub.filterOptions(this.scorecard.people()));

  private readonly peopleTickets = computed(() =>
    workHubPeopleTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  protected readonly statusCounts = computed(() => countTicketBrowseStatuses(this.peopleTickets()));

  private readonly browsedTickets = computed(() =>
    workHubBrowsedTickets(
      this.closedSource.tickets(),
      this.scorecard.people(),
      this.hubOptions(),
      this.browseQuery(),
    ),
  );

  protected readonly view = computed(() =>
    workSummaryStats(
      this.peopleTickets(),
      this.scorecard.people(),
      workHubBaseOptions(this.hubOptions()),
    ),
  );

  /** The exact ticket set `workSummaryStats` counts in the charts tab. */
  protected readonly chartTickets = computed(() => {
    const options = workHubBaseOptions(this.hubOptions());
    return filterWorkTickets(this.peopleTickets(), { ...options, people: options.people ?? this.scorecard.people() });
  });

  protected onStatusPointClick(args: ChartPointArgs): void {
    const point = this.view().statusShare[chartPointIndex(args)];
    if (!point) return;
    const tickets = this.chartTickets().filter((ticket) => workflowStatusOf(ticket) === point.x);
    this.chartDrill.openTickets(`ใบงานสถานะ ${point.x}`, tickets);
  }

  protected onTrackPointClick(args: ChartPointArgs): void {
    const point = this.view().trackShare[chartPointIndex(args)];
    if (!point) return;
    const tickets = this.chartTickets().filter((ticket) => trackDisplayLabel(ticket.track) === point.x);
    this.chartDrill.openTickets(`ใบงานสายงาน ${point.x}`, tickets);
  }

  /** WIP bar → that person's open tickets (same «not closed and not Done» rule as the chart). */
  protected onWipPointClick(args: ChartPointArgs): void {
    const bar = this.view().wipBars[chartPointIndex(args)];
    if (!bar) return;
    const tickets = this.chartTickets().filter(
      (ticket) =>
        ticket.assigneeId === bar.personId && !ticket.closed && workflowStatusOf(ticket) !== 'Done',
    );
    this.chartDrill.openTickets(`ใบงานเปิดของ ${bar.nickname}`, tickets, {
      note: `งานค้าง ${bar.openMd} MD`,
    });
  }

  protected readonly openGrouped = computed(() =>
    groupOpenWorkByDueBucket(
      this.browsedTickets(),
      this.scorecard.people(),
      workHubBaseOptions(this.hubOptions()),
    ),
  );

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }

  private readonly projectNameMap = computed(() => {
    const map = new Map<string, string>();
    for (const p of openprojectProjectCatalog()) {
      if (p.id != null) map.set(String(p.id), p.name || p.identifier);
      if (p.identifier) map.set(p.identifier.toLowerCase(), p.name || p.identifier);
    }
    return map;
  });

  protected readonly healthRollups = computed(() =>
    buildProjectRollups(
      workHubPeopleTickets(
        this.closedSource.tickets(),
        this.scorecard.people(),
        { ...this.hubOptions(), dueBucket: 'all' },
        this.browseQuery(),
      ),
    ),
  );

  protected readonly healthChips = computed<FilterChipOption[]>(() => {
    const rows = this.healthRollups();
    const count = (health: ProjectHealth) => rows.filter((row) => row.health === health).length;
    // Counts here are projects, not tickets: «ปิดครบ 0» can sit next to the ticket chip «เสร็จ 33»
    // because a project only counts as closed once every one of its tickets is closed.
    return [
      { id: 'all', label: 'ทุกโปรเจกต์', count: rows.length },
      { id: 'moving', label: PROJECT_HEALTH_LABEL.moving, count: count('moving'), hint: 'โปรเจกต์ที่มีใบกำลังเดินงาน' },
      { id: 'waiting', label: PROJECT_HEALTH_LABEL.waiting, count: count('waiting'), hint: 'โปรเจกต์ที่ใบเปิดทั้งหมดยังรออยู่' },
      { id: 'overdue', label: PROJECT_HEALTH_LABEL.overdue, count: count('overdue'), hint: 'โปรเจกต์ที่มีใบเปิดเลยกำหนดส่ง' },
      { id: 'closed', label: 'ปิดครบ', count: count('closed'), hint: 'โปรเจกต์ที่ทุกใบปิดแล้ว (นับเป็นโปรเจกต์ ไม่ใช่ใบ)' },
    ];
  });

  protected readonly filteredHealth = computed(() => {
    const filter = this.healthFilter();
    const rows = this.healthRollups();
    return filter === 'all' ? rows : rows.filter((row) => row.health === filter);
  });

  protected readonly healthTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredHealth().length / this.healthPageSize)),
  );

  protected readonly pagedHealth = computed(() => {
    const page = Math.min(this.healthPage(), this.healthTotalPages());
    const start = (page - 1) * this.healthPageSize;
    return this.filteredHealth().slice(start, start + this.healthPageSize);
  });

  protected setHealthFilter(id: string): void {
    if (id === 'all' || id === 'moving' || id === 'waiting' || id === 'overdue' || id === 'closed') {
      this.healthFilter.set(id);
      this.healthPage.set(1);
    }
  }

  protected setHealthPage(page: number): void {
    if (page >= 1 && page <= this.healthTotalPages()) this.healthPage.set(page);
  }

  protected healthLabel(health: ProjectHealth): string {
    return PROJECT_HEALTH_LABEL[health];
  }

  protected healthTone(health: ProjectHealth): BadgeTone {
    if (health === 'closed') return 'success';
    if (health === 'overdue') return 'danger';
    if (health === 'moving') return 'primary';
    return 'warning';
  }

  protected visibleAssignees(ids: readonly string[]): string[] {
    return ids.slice(0, 4);
  }

  protected assigneeOverflow(ids: readonly string[]): number {
    return Math.max(0, ids.length - 4);
  }

  protected personName(id: string): string {
    return this.scorecard.peopleById().get(id)?.nickname || id;
  }

  protected formatDue(iso: string | null): string {
    if (!iso) return 'ไม่มีกำหนดส่ง';
    return formatDateOnly(iso);
  }

  protected projectRoute(key: string): string[] | null {
    return projectDetailCommands(key);
  }

  protected resolveProjectTitle(projectKey: string, fallback: string): string {
    const map = this.projectNameMap();
    return (
      map.get(projectKey) ??
      map.get(projectKey.toLowerCase()) ??
      map.get(fallback) ??
      map.get(fallback.toLowerCase()) ??
      fallback
    );
  }

  protected readonly bucketChipOptions = computed<FilterChipOption[]>(() =>
    this.openGrouped().buckets.map((b) => ({
      id: b.bucket,
      label: b.label,
      count: b.count,
    })),
  );

  protected readonly activeBucket = computed(() => {
    const buckets = this.openGrouped().buckets;
    if (buckets.length === 0) return null;
    const chosen = this.selectedBucket();
    return buckets.find((b) => b.bucket === chosen) ?? buckets[0]!;
  });

  protected readonly projectTotalPages = computed(() => {
    const total = this.activeBucket()?.projects.length ?? 0;
    return Math.max(1, Math.ceil(total / this.projectPageSize));
  });

  protected readonly pagedProjects = computed(() => {
    const projects = this.activeBucket()?.projects ?? [];
    const page = Math.min(this.projectPage(), this.projectTotalPages());
    const start = (page - 1) * this.projectPageSize;
    return projects.slice(start, start + this.projectPageSize);
  });

  protected setSummaryTab(id: string): void {
    this.summaryTab.set(id === 'charts' ? 'charts' : 'buckets');
  }

  protected setBucket(id: string): void {
    this.selectedBucket.set(id);
    this.projectPage.set(1);
  }

  protected setProjectPage(page: number): void {
    if (page >= 1 && page <= this.projectTotalPages()) {
      this.projectPage.set(page);
    }
  }

  protected readonly summaryKpis = computed(() =>
    this.view().cards.map((card) => {
      let iconCss = 'e-icons e-table';
      let accent: KpiAccent = 'default';
      if (card.id === 'overdue') {
        iconCss = 'e-icons e-warning';
        accent = card.value !== '0' ? 'danger' : 'success';
        return { ...card, iconCss, accent };
      } else if (card.id === 'openMd') {
        iconCss = 'e-icons e-timeline-today';
        accent = 'violet';
      } else if (card.id === 'unassigned') {
        iconCss = 'e-icons e-people';
        accent = card.value !== '0' ? 'warning' : 'success';
      } else if (card.id === 'dueSoon') {
        iconCss = 'e-icons e-clock';
        accent = 'warning';
      } else if (card.id === 'weekMd') {
        iconCss = 'e-icons e-timeline-today';
        accent = 'violet';
      }
      return { ...card, iconCss, accent };
    }),
  );

  /**
   * KPI card → the tickets it counts. Same rules as `workSummaryStats` cards
   * (done = closed or Done · overdue = open with dueOn/firstDueOn before today · unplanned flag).
   */
  protected openSummaryCard(id: string): void {
    const tickets = this.chartTickets();
    const today = workHubBaseOptions(this.hubOptions()).today ?? todayInBangkok();
    const isDone = (ticket: Ticket) => Boolean(ticket.closed) || workflowStatusOf(ticket) === 'Done';
    if (id === 'openMd') {
      this.chartDrill.openTickets('ใบที่ยังเปิด (MD งานเปิดทั้งหมด)', tickets.filter((t) => !isDone(t)), {
        emptyText: 'ไม่มีใบที่เปิดอยู่',
      });
    } else if (id === 'unassigned') {
      this.chartDrill.openTickets('ใบที่ยังไม่มีผู้รับ', tickets.filter((t) => !isDone(t) && !t.assigneeId), {
        emptyText: 'ทุกใบมีผู้รับแล้ว',
      });
    } else if (id === 'overdue') {
      this.chartDrill.openTickets(
        `ใบที่เลยกำหนด (ไม่เกิน ${STALE_OVERDUE_DAYS} วัน)`,
        tickets.filter((t) => overdueAgeOf(t, today) === 'recent'),
        { emptyText: 'ไม่มีใบที่เลยกำหนด', note: OVERDUE_RULE_HINT },
      );
    } else if (id === 'unplanned') {
      this.chartDrill.openTickets('ใบงานนอกแผน', tickets.filter((t) => t.unplanned), {
        emptyText: 'ไม่มีใบงานนอกแผน',
      });
    }
  }

  protected openTicket(id: string): void {
    this.ticketDetail.open(id);
  }

  protected readonly statusDonutOptions = computed<SfDonutChartOptions>(() => {
    const share = this.view().statusShare;
    const total = share.reduce((sum, row) => sum + row.y, 0);
    const dark = this.theme.isDark();
    const palettes = share.length
      ? share.map((row) => workflowStageHexColor(row.x, dark))
      : prismChartPalette(dark);
    return {
      height: '250px',
      innerRadius: '62%',
      radius: '82%',
      centerLabel: `${total}<br>ใบ`,
      palettes,
      legend: { visible: true, position: 'Right', alignment: 'Center' },
      exportable: true,
      exportFileName: 'work-status-donut',
    };
  });

  protected readonly trackDonutOptions = computed<SfDonutChartOptions>(() => {
    const share = this.view().trackShare;
    const total = share.reduce((sum, row) => sum + row.y, 0);
    const dark = this.theme.isDark();
    const palettes = share.length
      ? share.map((row) => trackHexColor(row.x, dark))
      : prismChartPalette(dark);
    return {
      height: '250px',
      innerRadius: '62%',
      radius: '82%',
      centerLabel: `${total}<br>ใบ`,
      palettes,
      legend: { visible: true, position: 'Right', alignment: 'Center' },
      exportable: true,
      exportFileName: 'work-track-donut',
    };
  });

  protected readonly wipChartSeries = computed<SfChartSeriesConfig[]>(() => {
    const dark = this.theme.isDark();
    const bars = this.view().wipBars.map((b) => ({
      ...b,
      barColor: wipLoadHexColor(b.openMd, dark),
    }));
    return [
      {
        type: 'Column',
        dataSource: bars,
        xName: 'nickname',
        yName: 'openMd',
        name: 'งานค้าง MD',
        pointColorMapping: 'barColor',
        columnWidth: 0.45,
        cornerRadius: { topLeft: 8, topRight: 8 },
      },
    ];
  });

  protected readonly wipXAxis = { valueType: 'Category' as const, majorGridLines: { width: 0 } };
  protected readonly wipYAxis = {
    title: 'MD',
    opposedPosition: true,
    majorGridLines: { width: 1, dashArray: '4,4' },
    lineStyle: { width: 0 },
  };

  protected readonly wipChartOptions: SfChartOptions = {
    height: '250px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'work-wip-by-person',
    legend: { visible: false },
    enableAnimation: true,
  };

  protected readonly mdMandate = this.scorecard.mdMandateReport;
}
