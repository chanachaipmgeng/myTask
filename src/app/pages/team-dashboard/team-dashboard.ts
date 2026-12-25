import { pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RelockDialogComponent } from '../../shared/ui/relock-dialog/relock-dialog';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { canCaptureKpi, canReplaceLockedKpi, effectiveRole, onTimeTargetPct, trackWeights, weeklyQuotas } from '../../core/admin-settings';
import { createClosedTicketsSource } from '../../core/closed-tickets-source';
import { countsAsWeekLoad } from '../../core/capacity';
import { ApiClient, KpiSnapshotPeriodDto, KpiSnapshotRowDto } from '../../core/api-client';
import {
  type MdCompositionKind,
  type QuotaBarPoint,
  mdCompositionTickets,
  mdCompositionTrend,
  monthlyTrend,
  monthlyTrendTickets,
  personMonthIndexHeatmap,
} from '../../core/dashboard-charts';
import {
  ChartDrillLink,
  ChartDrillService,
  ChartPointArgs,
  chartPointIndex,
  chartSeriesIndex,
} from '../../core/chart-drill.service';
import { kpiExplanations } from '../../core/kpi-meaning';
import { KpiPeriodType, periodHasEnded, periodTypeOfKey, previousMonthKey, snapshotPeriodOptions } from '../../core/kpi-snapshot';
import type { TicketAlert } from '../../../../shared/domain/alerts';
import { closedRateLabel } from '../../../../shared/domain/closed-window';
import { displayMonthLabel } from '../../../../shared/domain/date-display';
import { countUnownedOpenForPeople, unownedOpenNote } from '../../../../shared/domain/ticket-counts';
import { badgeToneClass, type BadgeTone } from '../../shared/ui/badge';
import { canOpenPersonWorkspace } from '../../core/person-nav';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { ThemeService } from '../../core/theme.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { INDEX_TARGET, formatMd, sampleWorkloadPoints, sampleWorkloadTickets } from '../../core/scoring';
import { ShellNotice } from '../../core/shell-notice';
import { todayInBangkok } from '../../core/workflow';
import {
  FilterChipOption,
  FilterChipsComponent,
  FormFieldComponent,
  KpiStatCardComponent,
  LoadingSkeletonComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  ProfileCardComponent,
  SectionCardComponent,
  TimeCoverageNoticeComponent,
  lookupTeamName,
  prismChartPalette,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import { SfHeatmapCell, SfHeatmapComponent, SfHeatmapOptions } from '../../shared/sf/sf-heatmap/sf-heatmap';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { type WorkspaceTrackFilter } from '../../../../shared/domain/workspace-scope';
import { resolvePersonTeamId } from '../../../../shared/domain/work-views';
import { normalizeTrack, trackDisplayLabel, type Person } from '../../core/models';
import { TicketTypeChartComponent } from '../../shared/ui/ticket-type-chart/ticket-type-chart';

type TrackFilter = WorkspaceTrackFilter;

const LIVE_MODE = 'live';

import { TicketAssigneeComponent } from '../../shared/ui/ticket-assignee/ticket-assignee';

@Component({
  selector: 'app-team-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    RelockDialogComponent,
    TimeCoverageNoticeComponent,
    TicketAssigneeComponent,
    TicketTypeChartComponent,
    SfButtonComponent,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    ProfileCardComponent,
    SectionCardComponent,
    FormFieldComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfHeatmapComponent,
    SfDropdownComponent,
    SfGridComponent,
    SfMessageComponent,
    SfTextBoxComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './team-dashboard.html',
  styleUrl: './team-dashboard.scss',
})
export class TeamDashboard {
  protected readonly pageName = pageName;
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient, { optional: true });
  private readonly notice = inject(ShellNotice);
  private readonly workspace = inject(WorkspaceFilter);
  /** เฉพาะฉัน / ของทีม / เลือกคน บนแถบตัวกรองหลัก */
  private readonly browse = inject(TicketBrowseState);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  protected readonly theme = inject(ThemeService);

  protected readonly canCapture = canCaptureKpi;
  protected readonly canReplaceLocked = canReplaceLockedKpi;
  protected readonly track = signal<TrackFilter>('All');
  private readonly syncWorkspaceTrack = effect(() => {
    const track = this.workspace.track();
    if (this.track() !== track) {
      this.track.set(track);
    }
  });
  /**
   * The app's tickets plus the server's closed list (this year) for the people on screen — the
   * bootstrap holds only a fraction of a team's closed tickets. Same source as /cockpit.
   */
  protected readonly closed = createClosedTicketsSource(() => this.scopedPeople().map((p) => p.id));

  /** ใบที่ใช้คิดดัชนีบนการ์ด — รวมใบปิด ไม่ตามชิปสถานะเปิดของ Global Filter */
  protected readonly scoredTickets = computed(() => {
    const ids = new Set(this.scopedPeople().map((person) => person.id));
    return this.closed.tickets().filter((ticket) => ids.has(ticket.assigneeId));
  });

  /** คน/ใบสำหรับชาร์ต — member ใช้ทั้งทีมตัวเอง (ไม่ force person=self) */
  private readonly scopedPeople = computed(() => {
    if (effectiveRole() === 'member') {
      return this.memberTeamPeople();
    }
    const people = this.workspace.applyToPeople(this.scorecard.people());
    const narrow = this.browse.narrowPersonIds(this.workspace.selfPersonId());
    return narrow ? people.filter((p) => narrow.has(p.id)) : people;
  });
  private readonly scopedTickets = computed(() => {
    if (effectiveRole() === 'member') {
      const ids = new Set(this.memberTeamPeople().map((p) => p.id));
      return this.closed.tickets().filter((t) => ids.has(t.assigneeId));
    }
    const tickets = this.workspace.applyToTickets(this.closed.tickets(), this.scorecard.people());
    const narrow = this.browse.narrowPersonIds(this.workspace.selfPersonId());
    return narrow ? tickets.filter((t) => narrow.has(t.assigneeId)) : tickets;
  });

  private readonly memberTeamPeople = computed(() => {
    const myTeam = this.workspace.selfTeamId();
    if (!myTeam) return [];
    return this.scorecard
      .people()
      .filter((p) => p.active !== false && resolvePersonTeamId(p) === myTeam);
  });

  /** Teams the listed members actually belong to (the count next to the member count). */
  protected readonly memberTeamCount = computed(
    () => new Set(this.scopedPeople().map((p) => resolvePersonTeamId(p)).filter(Boolean)).size,
  );

  protected readonly teamMembers = computed(() => {
    const people = this.scopedPeople();
    const rows = this.scorecard.personRows();
    const rowMap = new Map(rows.map((r) => [r.id, r]));
    // In-hand work and the week's quota by the one rule of /me, /cockpit and the queue
    // (countsAsWeekLoad + openLoad, admin quotas, this week's leave and holidays).
    const loadMap = new Map(this.scorecard.workPlan().rows.map((r) => [r.id, r]));
    const selfId = this.workspace.selfPersonId();
    const role = effectiveRole();

    const teams = this.scorecard.teams();
    return people.map((p) => {
      const row = rowMap.get(p.id);
      const load = loadMap.get(p.id);
      const canOpen = role !== 'member' || p.id === selfId;
      // Member sees only their own score; teammates show workload without an index.
      const showScore = canOpen;
      return {
        id: p.id,
        nickname: p.nickname,
        fullName: p.fullName || p.nickname,
        track: p.track,
        role: p.jobTitle || p.role || '',
        teamName: lookupTeamName(resolvePersonTeamId(p), teams),
        index: showScore ? (row?.index ?? 0) : 0,
        scoreHidden: !showScore,
        quotaMd: load?.quota ?? weeklyQuotas()[p.level] ?? 0,
        inHandCount: load?.openCount ?? 0,
        inHandMd: Math.round((load?.openMd ?? 0) * 10) / 10,
        avatarUrl: p.avatarUrl,
        canOpen,
      };
    });
  });

  protected teamMembersPreview(teamId: string): Person[] {
    return this.scorecard
      .people()
      .filter((p) => p.active !== false && resolvePersonTeamId(p) === teamId)
      .slice(0, 6);
  }

  protected readonly activeTeamTab = signal<'charts' | 'heatmap'>('charts');
  protected readonly memberQuery = signal('');
  protected readonly showAllQuota = signal(false);

  /** Member: per-person scores of teammates (snapshot table, heatmap) stay hidden. */
  protected readonly showPeopleScores = computed(() => effectiveRole() !== 'member');
  /** Lead has one people list. Admin keeps the team roster separate from the org directory. */
  protected readonly peopleListRoute = computed(() => (effectiveRole() === 'lead' ? '/workspace/people' : '/team/members'));
  protected readonly peopleListLabel = computed(() => (effectiveRole() === 'lead' ? 'คนในทีม' : 'สมาชิกทีม'));

  protected readonly teamTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'charts', label: 'กราฟแนวโน้ม & โควตา' },
    ...(this.showPeopleScores() ? [{ id: 'heatmap', label: 'คะแนนรายคน' }] : []),
  ]);
  /** Members can open only their own card. */
  protected readonly asideSubtitle = computed(
    () => `${this.teamMembers().length} คน · ${effectiveRole() === 'member' ? 'กดการ์ดของคุณเพื่อเปิดโปรไฟล์' : 'กดการ์ดเพื่อเปิดโปรไฟล์'}`,
  );

  /** รายชื่อในแผงขวา (ค้นจากชื่อ/ตำแหน่ง/ทีม) เรียงตามชื่อ */
  protected readonly filteredMembers = computed(() => {
    const q = this.memberQuery().trim().toLowerCase();
    return this.teamMembers()
      .filter((m) => !q || `${m.nickname} ${m.fullName} ${m.role} ${m.teamName}`.toLowerCase().includes(q))
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));
  });

  protected setTeamTab(id: string): void {
    if (id === 'heatmap' && !this.showPeopleScores()) return;
    if (id === 'charts' || id === 'heatmap') {
      this.activeTeamTab.set(id);
    }
  }
  protected toggleShowAllQuota(): void {
    this.showAllQuota.update((v) => !v);
  }

  protected openMember(personId: string): void {
    if (!canOpenPersonWorkspace(personId)) return;
    void this.workspace.navigateWithFilter(['/workspace/people', personId]);
  }

  protected openAlert(ticketId: string): void {
    const id = ticketId?.trim();
    if (id) this.ticketDetail.open(id);
  }
  protected readonly periodMode = signal(LIVE_MODE);
  protected readonly periods = signal<KpiSnapshotPeriodDto[]>([]);
  protected readonly snapshotRows = signal<KpiSnapshotRowDto[]>([]);
  protected readonly captureKey = signal(previousMonthKey(todayInBangkok()));
  protected readonly captureType = computed<KpiPeriodType>(() => periodTypeOfKey(this.captureKey()));
  private readonly lockableOptions = snapshotPeriodOptions(todayInBangkok());
  /** Periods that can be locked; those already locked say so. */
  protected readonly captureOptions = computed(() => {
    const locked = new Set(this.periods().map((p) => `${p.periodType}|${p.periodKey}`));
    return this.lockableOptions.map((o) => ({
      value: o.key,
      text: o.label + (locked.has(`${o.type}|${o.key}`) ? ' · ล็อกแล้ว' : ''),
    }));
  });
  protected readonly isExistingSnapshot = computed(() => {
    const type = this.captureType();
    const key = this.captureKey().trim();
    return this.periods().some((p) => p.periodType === type && p.periodKey === key);
  });
  protected readonly capturing = signal(false);
  protected readonly snapshotMessage = signal('');
  protected readonly snapshotError = signal('');
  protected readonly loadingSnapshot = signal(false);
  /** Only the latest locked-period request may fill the table. */
  private snapshotSeq = 0;

  protected readonly palette = computed(() => prismChartPalette(this.theme.isDark()));
  protected readonly target = INDEX_TARGET;
  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly quotaCategoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
    // Bars draw bottom-up; inverted, the heaviest load is on top like the sorted list.
    isInversed: true,
  };
  protected readonly percentAxis = {
    minimum: 0,
    opposedPosition: true,
    title: 'เปอร์เซ็นต์',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorGridLines: { width: 1, dashArray: '4,4' },
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  /** MD axis under the horizontal quota bars. */
  protected readonly quotaValueAxis = {
    minimum: 0,
    title: 'MD',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorGridLines: { width: 1, dashArray: '4,4' },
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly quotaAxis = {
    minimum: 0,
    opposedPosition: true,
    title: 'MD',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorGridLines: { width: 1, dashArray: '4,4' },
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };

  protected readonly snapshotColumns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 175, cellType: 'person', personIdField: 'personId' },
    { field: 'trackLabel', headerText: 'สาย', width: 115, cellType: 'badge' },
    { field: 'index', headerText: 'ดัชนี', width: 140, format: 'N1', cellType: 'progress' },
    { field: 'closedCount', headerText: 'ใบปิด', width: 90, textAlign: 'Right', cellType: 'metric' },
    { field: 'closedMd', headerText: 'MD ปิด', width: 105, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'planIndex', headerText: 'ปิดตามแผน %', width: 125, textAlign: 'Right', format: 'N1', cellType: 'metric', suffix: '%' },
    { field: 'weighted', headerText: 'คะแนนรายใบ (ถ่วง MD)', width: 165, textAlign: 'Right', format: 'N1', cellType: 'metric' },
  ];
  protected readonly snapshotGridOptions: SfGridOptions = listGridOptions({
    id: 'team-snapshot-grid-v2',
    height: '320',
    excelExport: true,
    exportFileName: 'team-kpi-snapshot',
  });

  protected readonly sampleDonutOptions = computed<SfDonutChartOptions>(() => {
    const md = this.samplePoints().reduce((sum, point) => sum + point.y, 0);
    return {
      height: '260px',
      innerRadius: '64%',
      radius: '84%',
      centerLabel: formatMd(md),
      centerSubLabel: 'MD รวม',
      palettes: this.palette(),
      // Up to 36 slices: values in labels get cut off, so the legend and tooltip carry them.
      showDataLabel: false,
      // The chart's legend pages after one row; the list under the chart wraps and shows MD.
      legend: { visible: false },
      tooltip: { enable: true, format: '${point.x}: <b>${point.y}</b> MD' },
      exportable: true,
      exportFileName: 'team-sample-donut',
    };
  });

  protected readonly monthlySeries = computed<SfChartSeriesConfig[]>(() => {
    const pts = this.monthlyPoints();
    const seriesMarker = { visible: true, width: 7, height: 7, shape: 'Circle', isFilled: true };
    return [
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'plan', name: 'ปิดตามแผน', width: 2.5, fill: '#2746b3', marker: seriesMarker },
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'accuracy', name: 'ความแม่น', width: 2.5, fill: '#0d9488', marker: seriesMarker },
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'rework', name: 'Rework', width: 2.5, fill: '#e11d48', marker: seriesMarker },
    ];
  });
  protected readonly monthlyChartOptions: SfChartOptions = {
    height: '260px',
    exportable: true,
    fullscreenable: true,
    zoomable: true,
    crosshair: true,
    exportFileName: 'team-monthly-trend',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: { enable: true, shared: true, enableMarker: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b>' },
  };

  protected readonly quotaSeries = computed<SfChartSeriesConfig[]>(() => {
    const pts = this.visibleQuotaPoints();
    const dark = this.theme.isDark();
    return [
      // sf-chart maps #0d9488 to its dark step and rounds the last bar's end itself.
      { type: 'StackingBar', dataSource: pts, xName: 'nickname', yName: 'used', name: 'ใช้แล้ว', fill: '#0d9488', columnWidth: 0.6 },
      {
        type: 'StackingBar',
        dataSource: pts,
        xName: 'nickname',
        yName: 'free',
        name: 'ว่าง',
        fill: dark ? '#5eead4' : '#99f6e4',
        opacity: dark ? 0.55 : 1,
        columnWidth: 0.6,
      },
    ];
  });
  /**
   * One row per person (28px), like the ticket-type chart. The floor 236px stays off sf-chart's
   * standard heights (240–340px), which it would round to 320px and make 6 rows taller than 7.
   */
  protected readonly quotaChartOptions = computed<SfChartOptions>(() => ({
    height: `${Math.max(236, this.visibleQuotaPoints().length * 28 + 90)}px`,
    exportable: true,
    fullscreenable: true,
    exportFileName: 'team-quota-bars',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: { enable: true, shared: true, enableMarker: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b> MD' },
  }));

  protected readonly mdCompSeries = computed<SfChartSeriesConfig[]>(() => {
    const pts = this.mdCompositionPoints();
    // Markers give each month a click target (areas alone do not fire pointClick reliably).
    const marker = { visible: true, width: 6, height: 6, shape: 'Circle', isFilled: true };
    return [
      { type: 'StackingArea', dataSource: pts, xName: 'month', yName: 'plannedMd', name: 'งานในแผน', fill: '#2746b3', opacity: 0.84, marker },
      { type: 'StackingArea', dataSource: pts, xName: 'month', yName: 'unplannedGeneralMd', name: 'งานนอกแผน', fill: '#0d9488', opacity: 0.84, marker },
      { type: 'StackingArea', dataSource: pts, xName: 'month', yName: 'mdMandateMd', name: 'งานด่วนผู้บริหาร (MD-Direct)', fill: '#f59e0b', opacity: 0.9, marker },
    ];
  });
  protected readonly mdCompChartOptions: SfChartOptions = {
    height: '270px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'team-md-composition',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: { enable: true, shared: true, enableMarker: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b>' },
  };

  protected readonly alerts = computed(() => {
    const scopedIds = new Set(this.scopedTickets().map((t) => t.id));
    return this.scorecard
      .alerts()
      .filter((a) => scopedIds.has(a.ticketId))
      .map((a) => ({ ...a, kindLabel: ALERT_KIND[a.kind].label, kindClass: badgeToneClass(ALERT_KIND[a.kind].tone) }))
      .sort((a, b) => ALERT_KIND[a.kind].rank - ALERT_KIND[b.kind].rank || a.ticketId.localeCompare(b.ticketId));
  });
  protected readonly alertPreviewCount = ALERT_PREVIEW;
  protected readonly explanations = computed(() => kpiExplanations(this.scopedTickets(), this.scopedPeople()));
  protected readonly filterHint = computed(() =>
    this.workspace.hasActiveFilter() ? `กำลังกรอง: ${this.workspace.filterSummary()}` : '',
  );

  protected readonly viewingLive = computed(() => this.periodMode() === LIVE_MODE);

  protected readonly periodOptions = computed(() => [
    { text: 'ปัจจุบัน (คำนวณสด)', value: LIVE_MODE },
    ...this.periods().map((period) => ({
      text: `งวด ${periodLabel(period.periodType, period.periodKey)} (ล็อกไว้ · ${period.rowCount} คน)`,
      value: `${period.periodType}|${period.periodKey}`,
    })),
  ]);
  /** Title of the locked-scores table. */
  protected readonly snapshotTitle = computed(() => {
    const [type, key] = this.periodMode().split('|');
    return key ? `คะแนนที่ล็อกไว้ งวด ${periodLabel(type as KpiPeriodType, key)}` : 'คะแนนที่ล็อกไว้';
  });

  /** True while the closed list is on its way: closed-ticket charts wait instead of drawing a partial set. */
  protected readonly closedPending = this.closed.pending;

  protected readonly monthlyPoints = computed(() =>
    this.closed.pending()
      ? []
      : monthlyTrend(this.scopedPeople(), this.scopedTickets(), this.track(), {
          leaves: this.scorecard.leaves(),
          afterMonth: this.closed.partialMonth(),
        }),
  );
  /**
   * The member cards' rows (scorecard.workPlan: one load rule, admin quotas, this week's leave and
   * holidays, all open work), so a person's bar, card and drill agree.
   */
  protected readonly quotaPoints = computed<QuotaBarPoint[]>(() => {
    const ids = new Set(this.scopedPeople().map((p) => p.id));
    const track = this.track();
    return this.scorecard
      .workPlan()
      .rows.filter((row) => ids.has(row.id) && (track === 'All' || row.track === track))
      .map((row) => ({ id: row.id, nickname: row.nickname, track: row.track, used: row.openMd, free: Math.max(0, row.freeMd) }))
      .sort((a, b) => b.used - a.used || b.free - a.free || a.nickname.localeCompare(b.nickname, 'th'));
  });
  protected readonly visibleQuotaPoints = computed(() => {
    const pts = this.quotaPoints();
    return this.showAllQuota() || pts.length <= 16 ? pts : pts.slice(0, 16);
  });
  protected readonly mdCompositionPoints = computed(() => {
    if (this.closed.pending()) return [];
    const tickets = this.scopedTickets();
    const points = mdCompositionTrend(tickets).map((p) => ({ ...p, monthLabel: p.month }));
    // Months up to the one the closed window starts in are only partly loaded: say so on the axis.
    const partialMonth = this.closed.partialMonth();
    if (!partialMonth) return points;
    const keys = [...new Set(tickets.filter((t) => t.closed && t.closedOn).map((t) => t.closedOn!.slice(0, 7)))].sort();
    return points.map((p, i) => (keys[i] && keys[i] <= partialMonth ? { ...p, month: `${p.month} (บางส่วน)` } : p));
  });
  /** Same index as /cockpit's monthly line: admin track weights, leave, no partly loaded month. */
  protected readonly indexHeatmap = computed(() =>
    personMonthIndexHeatmap(this.closed.pending() ? [] : this.scopedPeople(), this.scopedTickets(), trackWeights(), {
      leaves: this.scorecard.leaves(),
      afterMonth: this.closed.partialMonth(),
    }),
  );
  protected readonly heatCells = computed<SfHeatmapCell[]>(() =>
    this.indexHeatmap().cells.map((cell) => ({
      x: cell.month,
      y: cell.nickname,
      value: cell.index,
    })),
  );
  protected readonly heatOptions = computed<SfHeatmapOptions>(() => ({
    height: `${Math.max(300, this.indexHeatmap().people.length * 26 + 108)}px`,
    xTitle: 'เดือนที่ปิดงาน',
  }));

  protected readonly samplePoints = computed(() =>
    sampleWorkloadPoints(this.scopedTickets(), this.track()),
  );

  /** Legend under the donut: slice colour (same palette order), name and MD. */
  protected readonly sampleLegend = computed(() => {
    const colors = this.palette();
    return this.samplePoints().map((point, i) => ({ label: point.x, md: point.text ?? '', color: colors[i % colors.length] }));
  });

  /** The donut's own total: closed tickets count actual MD, open ones their estimate. */
  protected readonly sampleSummary = computed(() => {
    const md = this.samplePoints().reduce((sum, point) => sum + point.y, 0);
    return `${formatMd(md)} MD (ใบปิดใช้ MD จริง · ใบเปิดใช้ประมาณการ)`;
  });

  protected readonly snapshotTableRows = computed(() => {
    const track = this.track();
    // The team filter by team membership of everyone (active or not): a frozen period keeps
    // people who have since left or moved. Picked people narrow it further.
    const teamId = effectiveRole() === 'member' ? this.workspace.selfTeamId() : this.workspace.teamId();
    const inTeam = teamId
      ? new Set(this.scorecard.people().filter((p) => resolvePersonTeamId(p) === teamId).map((p) => p.id))
      : null;
    const picked = effectiveRole() === 'member' ? null : this.browse.narrowPersonIds(this.workspace.selfPersonId());
    return this.snapshotRows()
      .filter(
        (row) =>
          (!inTeam || inTeam.has(row.personId)) &&
          (!picked || picked.has(row.personId)) &&
          (track === 'All' || row.track === track),
      )
      .map((row) => ({
        personId: row.personId,
        nickname: row.nickname,
        trackLabel: trackDisplayLabel(row.track),
        index: round1(row.score.developmentIndex),
        closedCount: row.score.closedCount,
        closedMd: row.score.closedMd,
        planIndex: round1(row.score.planIndexPct),
        weighted: round1(row.score.weightedScore),
      }));
  });

  /** เป้าส่งตรงเวลาจากตั้งค่าระบบ (เดียวกับ /cockpit) — 75 คือเป้าดัชนี ไม่ใช่เป้าตรงเวลา */
  protected readonly onTimeTarget = onTimeTargetPct;
  /** Which closed tickets the KPIs and charts cover (this year, or what loaded). */
  protected readonly closedWindowHint = this.closed.windowHint;
  /** A member sees only their own score, so the card is theirs, not a team average. */
  protected readonly indexIsMine = computed(() => effectiveRole() === 'member');

  /** Until deferred tickets, server scores and the closed list are in, the KPIs show «…». */
  protected readonly dataLoading = computed(
    () =>
      this.scorecard.ticketsLoading() ||
      (this.api !== null && this.scorecard.bootstrapState() === 'ready' && !this.scorecard.ledgerSettled()) ||
      this.closed.pending(),
  );

  /** Hero uses the same people and tickets as the member cards. */
  protected readonly liveContext = computed(() => {
    const tickets = this.scoredTickets();
    const members = this.teamMembers();
    const closed = tickets.filter((ticket) => ticket.closed);
    // Same rule as the score and /cockpit: a closed ticket is on time when it reached QA by its first due date.
    const onTimeHit = closed.filter((ticket) => (ticket.weekOffset ?? 0) <= 0).length;
    const firstPass = closed.filter((ticket) => (ticket.reopenCount ?? 0) <= 0).length;
    const indexed = members.filter((member) => !member.scoreHidden && member.index > 0);
    const avgIndex = indexed.length
      ? Math.round((indexed.reduce((sum, member) => sum + member.index, 0) / indexed.length) * 10) / 10
      : 0;
    const inHand = members.reduce((sum, member) => sum + member.inHandCount, 0);
    return {
      tasks: tickets.length,
      tasksLabel: tickets.length.toLocaleString('th-TH'),
      openCount: (tickets.length - closed.length).toLocaleString('th-TH'),
      inHandCount: inHand.toLocaleString('th-TH'),
      closedCount: closed.length.toLocaleString('th-TH'),
      onTimePct: closed.length ? Math.round((onTimeHit / closed.length) * 1000) / 10 : 0,
      firstPassQaPct: closed.length ? Math.round((firstPass / closed.length) * 1000) / 10 : 0,
      /** No closed ticket in the window: the rates have no value (shown as —, not 0%). */
      hasClosed: closed.length > 0,
      onTimeLabel: closedRateLabel(closed.length ? (onTimeHit / closed.length) * 100 : 0, closed.length, 1),
      firstPassLabel: closedRateLabel(closed.length ? (firstPass / closed.length) * 100 : 0, closed.length, 1),
      unownedNote: unownedOpenNote(
        effectiveRole() === 'member'
          ? 0
          : countUnownedOpenForPeople(this.scorecard.tickets(), this.scorecard.people(), this.scopedPeople()),
      ),
      avgIndexLabel: indexed.length ? String(avgIndex) : '—',
      indexedCount: indexed.length,
    };
  });

  constructor() {
    this.browse.peopleScope.set(effectiveRole() === 'member' ? 'mine' : 'team');
    if (effectiveRole() !== 'member') {
      inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
    }
    void this.scorecard.whenReady().then(() => this.reloadPeriods());
  }

  protected setTrackChip(value: string): void {
    this.workspace.setTrack(value);
    this.track.set(this.workspace.track());
  }

  protected drillToWork(): void {
    void this.workspace.navigateWithFilter(['/work']);
  }

  protected drillToTickets(): void {
    void this.workspace.navigateWithFilter(['/quality/tickets']);
  }

  /** Every ticket with an alert, in the drill dialog (which orders by MD). */
  protected openAllAlerts(): void {
    const byId = new Map(this.scopedTickets().map((t) => [t.id, t]));
    const seen = new Set<string>();
    const tickets = this.alerts()
      .map((a) => a.ticketId)
      .filter((id) => !seen.has(id) && !!seen.add(id))
      .map((id) => byId.get(id))
      .filter((t): t is NonNullable<typeof t> => !!t);
    this.chartDrill.openTickets('ใบงานที่มีแจ้งเตือน', tickets, {
      note: `${this.alerts().length.toLocaleString('th-TH')} แจ้งเตือน · ${tickets.length.toLocaleString('th-TH')} ใบ · เลยกำหนด / เกิน MD / SLA`,
      more: this.ticketListLink(),
    });
  }

  /** Footer link of a drill dialog: the ticket list with the current workspace filter. */
  private ticketListLink(): ChartDrillLink {
    const queryParams: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.workspace.filterQueryParams())) {
      if (value != null && value !== '') queryParams[key] = String(value);
    }
    return { label: 'ดูในรายการใบงาน', commands: ['/quality/tickets'], queryParams };
  }

  private personLink(personId: string, nickname: string): ChartDrillLink | undefined {
    return canOpenPersonWorkspace(personId)
      ? { label: `เปิดพื้นที่ทำงานของ ${nickname}`, commands: ['/workspace/people', personId] }
      : undefined;
  }

  /** «งานของสมาชิก» KPI → the same tickets `liveContext().tasks` counts. */
  protected openMemberTasks(): void {
    this.chartDrill.openTickets('ใบงานของสมาชิกในทีม', this.scoredTickets(), {
      emptyText: 'ยังไม่มีใบงานของสมาชิก',
      more: this.ticketListLink(),
    });
  }

  /** Bug / Custom / Enhancement แยกสาย → ใบงานในกลุ่มนั้น */
  protected onSamplePointClick(args: ChartPointArgs): void {
    const slice = this.samplePoints()[chartPointIndex(args)];
    if (!slice) return;
    const tickets = sampleWorkloadTickets(this.scopedTickets(), this.track(), slice.x);
    this.chartDrill.openTickets(`ใบงาน ${slice.x}`, tickets, {
      note: `กราฟนับ ${formatMd(slice.y)} MD (ใบปิดใช้ MD จริง · ใบเปิดใช้ประมาณการ)`,
      more: this.ticketListLink(),
    });
  }

  /** เส้นรายเดือน → ใบที่ปิดในเดือนนั้น */
  protected onMonthlyPointClick(args: ChartPointArgs): void {
    const point = this.monthlyPoints()[chartPointIndex(args)];
    if (!point) return;
    const tickets = monthlyTrendTickets(this.scopedPeople(), this.scopedTickets(), this.track(), point.month);
    this.chartDrill.openTickets(`ใบงานที่ปิดเดือน ${point.month}`, tickets, {
      note: `ปิดตามแผน ${point.plan}% · ความแม่น ${point.accuracy}% · Rework ${point.rework}%`,
    });
  }

  /** โควตา → ใบงานที่ยังเปิดของคนนั้น (ใช้แล้ว = ประมาณการของใบเปิด) */
  protected onQuotaPointClick(args: ChartPointArgs): void {
    const point = this.visibleQuotaPoints()[chartPointIndex(args)];
    if (!point) return;
    const today = todayInBangkok();
    const qaTrack = normalizeTrack(point.track) === 'QA';
    const tickets = this.scorecard
      .tickets()
      .filter((ticket) => ticket.assigneeId.trim() === point.id && countsAsWeekLoad(ticket, today, { qaTrack }));
    this.chartDrill.openTickets(`งานในมือของ ${point.nickname}`, tickets, {
      note: `ใช้แล้ว ${formatMd(point.used)} MD · ว่าง ${formatMd(point.free)} MD`,
      more: this.personLink(point.id, point.nickname),
    });
  }

  /** องค์ประกอบ MD → ใบที่ปิดในเดือนนั้นตามประเภท (ชั้นที่กด) */
  protected onMdCompPointClick(args: ChartPointArgs): void {
    const point = this.mdCompositionPoints()[chartPointIndex(args)];
    const kinds: { kind: MdCompositionKind; label: string }[] = [
      { kind: 'planned', label: 'ในแผน' },
      { kind: 'unplanned', label: 'งานนอกแผน' },
      { kind: 'mandate', label: 'งานด่วนผู้บริหาร (MD-Direct)' },
    ];
    const series = kinds[chartSeriesIndex(args)];
    if (!point || !series) return;
    const tickets = mdCompositionTickets(this.scopedTickets(), point.monthLabel, series.kind);
    this.chartDrill.openTickets(`ใบงาน${series.label} ที่ปิดเดือน ${point.month}`, tickets, {
      note: 'MD ในกราฟนับจาก MD ใช้จริง (ไม่มีจึงใช้ประมาณการ)',
    });
  }

  /** Heatmap → ใบที่ปิดของคนนั้นในเดือนนั้น (ชุดที่ใช้คิดดัชนีในช่อง) */
  protected onHeatmapCellClick(args: { xLabel?: string; yLabel?: string; xValue?: unknown; yValue?: unknown }): void {
    const nickname = String(args.yLabel ?? args.yValue ?? '').trim();
    const month = String(args.xLabel ?? args.xValue ?? '').trim();
    const cell = this.indexHeatmap().cells.find((c) => c.nickname === nickname && c.month === month);
    if (!cell) return;
    const tickets = this.scopedTickets().filter(
      (ticket) =>
        ticket.assigneeId === cell.personId &&
        ticket.closed &&
        ticket.closedOn?.slice(0, 7) === cell.monthKey,
    );
    this.chartDrill.openTickets(`ใบงานที่ ${cell.nickname} ปิดเดือน ${cell.month}`, tickets, {
      note: `ดัชนี ${cell.index}`,
      more: this.personLink(cell.personId, cell.nickname),
    });
  }

  protected setPeriodMode(raw: unknown): void {
    const value = String(raw ?? LIVE_MODE);
    this.periodMode.set(value);
    this.snapshotMessage.set('');
    if (value === LIVE_MODE) {
      this.snapshotRows.set([]);
      this.snapshotError.set('');
      return;
    }
    const [periodType, periodKey] = value.split('|') as [KpiPeriodType, string];
    void this.loadSnapshot(periodType, periodKey);
  }

  protected onCaptureKey(raw: unknown): void {
    const key = String(raw ?? '').trim();
    if (this.lockableOptions.some((o) => o.key === key) && key !== this.captureKey()) {
      this.captureKey.set(key);
      this.snapshotMessage.set('');
    }
  }

  private readonly relockDialog = viewChild(RelockDialogComponent);
  protected readonly capturePeriodText = computed(() => periodLabel(this.captureType(), this.captureKey()));
  protected readonly captureEndsLater = computed(
    () => !this.isExistingSnapshot() && !periodHasEnded(this.captureType(), this.captureKey(), todayInBangkok()),
  );

  /** A period already locked is replaced only by an admin, with a reason. */
  protected requestCapture(): void {
    if (this.isExistingSnapshot()) this.relockDialog()?.open();
    else void this.captureSnapshot();
  }

  protected async captureSnapshot(replaceReason?: string): Promise<void> {
    this.snapshotMessage.set('');
    if (!this.canCapture()) {
      this.snapshotError.set('เฉพาะผู้ดูแลระบบหรือหัวหน้าทีมที่ล็อกคะแนนได้');
      return;
    }
    if (!this.api) {
      this.snapshotError.set('โหมดข้อมูลตัวอย่างไม่บันทึกคะแนนลงเซิร์ฟเวอร์');
      return;
    }
    const periodType = this.captureType();
    const periodKey = this.captureKey().trim();
    if (!this.lockableOptions.some((o) => o.key === periodKey)) {
      this.snapshotError.set('เลือกงวดจากรายการก่อน');
      return;
    }
    this.capturing.set(true);
    this.snapshotError.set('');
    try {
      const result = await this.api.captureKpiSnapshot(periodType, periodKey, replaceReason);
      if (!result.ok) {
        const text = result.message ?? 'ล็อกคะแนนไม่สำเร็จ';
        this.snapshotError.set(text);
        this.notice.error(text);
        return;
      }
      const text = `ล็อกคะแนนงวด ${periodLabel(periodType, periodKey)} แล้ว ${(result.count ?? 0).toLocaleString('th-TH')} คน`;
      this.snapshotMessage.set(text);
      this.notice.success(text);
      await this.reloadPeriods();
      this.periodMode.set(`${periodType}|${periodKey}`);
      await this.loadSnapshot(periodType, periodKey);
    } catch (error) {
      const text = error instanceof Error ? error.message : 'ล็อกคะแนนไม่สำเร็จ';
      this.snapshotError.set(text);
      this.notice.error(text);
    } finally {
      this.capturing.set(false);
    }
  }

  private async reloadPeriods(): Promise<void> {
    if (!this.api || !this.scorecard.usingApi()) {
      this.periods.set([]);
      return;
    }
    try {
      const result = await this.api.listKpiSnapshotPeriods();
      this.periods.set(result.periods);
    } catch {
      this.periods.set([]);
    }
  }

  private async loadSnapshot(periodType: KpiPeriodType, periodKey: string): Promise<void> {
    if (!this.api) {
      this.snapshotRows.set([]);
      return;
    }
    const mine = ++this.snapshotSeq;
    const current = () => mine === this.snapshotSeq && this.periodMode() === `${periodType}|${periodKey}`;
    this.loadingSnapshot.set(true);
    this.snapshotError.set('');
    try {
      const result = await this.api.listKpiSnapshots(periodType, periodKey);
      if (!current()) return;
      if (!result.ok) {
        this.snapshotRows.set([]);
        this.snapshotError.set(result.message ?? 'โหลดคะแนนที่ล็อกไว้ไม่สำเร็จ');
        return;
      }
      this.snapshotRows.set(result.rows);
    } catch (error) {
      if (!current()) return;
      this.snapshotRows.set([]);
      this.snapshotError.set(error instanceof Error ? error.message : 'โหลดคะแนนที่ล็อกไว้ไม่สำเร็จ');
    } finally {
      if (mine === this.snapshotSeq) this.loadingSnapshot.set(false);
    }
  }
}

/** Alerts listed in the aside before «ดูทั้งหมด». */
const ALERT_PREVIEW = 8;
/** Short label, bell-drawer tone and urgency order of each alert kind. */
const ALERT_KIND: Record<TicketAlert['kind'], { label: string; tone: BadgeTone; rank: number }> = {
  'policy-breach': { label: 'เลย Policy', tone: 'danger', rank: 0 },
  deadline: { label: 'กำหนดส่ง', tone: 'warning', rank: 1 },
  overrun: { label: 'MD จะเกิน', tone: 'coral', rank: 2 },
  'policy-alert': { label: 'เตือน SLA', tone: 'info', rank: 3 },
};

/** «ธ.ค. 2026» for a month key, «ไตรมาส 2026-Q4» for a quarter. */
function periodLabel(type: KpiPeriodType, key: string): string {
  return type === 'quarter' ? `ไตรมาส ${key}` : displayMonthLabel(key);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
