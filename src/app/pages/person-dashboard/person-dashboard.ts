import { ACCESS_LABEL_TH } from '../../../../shared/domain/access-from-roles';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { SpeechToTextModule, TranscriptChangedEventArgs } from '@syncfusion/ej2-angular-inputs';
import { map } from 'rxjs';
import { ApiClient } from '../../core/api-client';
import { canEditAdmin, currentViewer, effectiveRole, trackWeights, weeklyQuotas } from '../../core/admin-settings';
import { AccessRole, Level, Track, Person } from '../../core/models';
import { ShellNotice } from '../../core/shell-notice';
import { accuracyScatterPoints, mdCompositionTrend, scoreWaterfall } from '../../core/dashboard-charts';
import { personDashboard } from '../../core/person-dashboard';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  FilterChipOption,
  FilterChipsComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  prismChartPalette,
} from '../../shared/ui';
import {
  SfChartComponent,
  SfChartOptions,
  SfChartSeriesConfig,
  scatterBandSeries,
  scorePartWaterfallSeries,
} from '../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTextBoxComponent } from '../../shared/sf/sf-textbox/sf-textbox';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  defaultThaiSpeechButtonSettings,
  mergeSpeechTranscript,
  speechErrorMessageTh,
} from '../../shared/speech-to-text';

interface OlsDataPoint {
  month: string;
  ols: number;
}

interface OlsSummaryInfo {
  slope: number;
  text: string;
  badgeClass: string;
}

@Component({
  selector: 'app-person-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonModule,
    FilterChipsComponent,
    KpiStatCardComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    SpeechToTextModule,
    RouterLink,
    SectionCardComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfGridComponent,
    SfMessageComponent,
    SfTextBoxComponent,
    SfDialogComponent,
    SfDropdownComponent,
  ],
  templateUrl: './person-dashboard.html',
})
export class PersonDashboard {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly notice = inject(ShellNotice);
  protected readonly theme = inject(ThemeService);
  private readonly isHubOls = !!this.route.snapshot.data['hubOls'];

  // Manage Employee State
  protected readonly manageDialogOpen = signal(false);
  protected readonly manageSaving = signal(false);
  protected readonly manageAccess = signal<AccessRole>('member');
  /** Where this person's access comes from, and what their myProject roles would give. */
  protected readonly manageAccessInfo = signal<{
    source: 'manual' | 'myproject';
    derivedAccess: AccessRole;
    fromRole: string | null;
  } | null>(null);
  /** Save as 'follow myProject' (drops the manual override). */
  protected readonly manageFollowMyProject = signal(false);
  protected readonly accessLabel = ACCESS_LABEL_TH;
  protected readonly manageLevel = signal<Level>('Mid');
  protected readonly manageTrack = signal<Track>('Implement');
  protected readonly manageTeamId = signal<string>('');
  protected readonly manageManagerId = signal<string>('');
  protected readonly manageGitlab = signal<string>('');
  protected readonly manageOpId = signal<string>('');
  protected readonly manageActive = signal<boolean>(true);
  protected readonly manageAllowedTeams = signal<string[]>([]);
  protected readonly manageTab = signal<'profile' | 'teams'>('profile');
  protected readonly manageTabOptions = computed((): FilterChipOption[] => [
    { id: 'profile', label: 'ข้อมูลและสายบังคับบัญชา' },
    { id: 'teams', label: 'ขอบเขตทีม', count: this.manageAllowedTeams().length },
  ]);

  protected setManageTab(id: string): void {
    if (id === 'profile' || id === 'teams') {
      this.manageTab.set(id);
    }
  }

  protected readonly currentPerson = computed(() => {
    const id = this.personId();
    return this.scorecard.people().find((p) => p.id === id);
  });

  protected readonly canManagePerson = computed(() => {
    if (canEditAdmin() || effectiveRole() === 'admin') return true;
    const role = effectiveRole();
    const me = currentSession()?.person.id ?? currentViewer().id;
    const p = this.currentPerson();
    if (role === 'manager' && p && (p.managerId === me || (p.teamId && this.scorecard.teams().some((t) => t.id === p.teamId && t.leadId === me)))) {
      return true;
    }
    return false;
  });

  protected readonly managerDropdownOptions = computed(() => {
    const opts = [{ value: '', text: '-- ไม่มีผู้จัดการสายตรง --' }];
    const meId = this.personId();
    const candidates = this.scorecard.people().filter((p) => p.id !== meId && (p.access === 'admin' || p.access === 'executive' || p.access === 'manager' || p.access === 'lead'));
    for (const c of candidates) {
      opts.push({ value: c.id, text: `${c.nickname} (${c.fullName || c.role || c.access})` });
    }
    return opts;
  });

  protected readonly teamDropdownOptions = computed(() => {
    const opts = [{ value: '', text: '-- ไม่มีสังกัดทีม --' }];
    for (const t of this.scorecard.teams()) {
      opts.push({ value: t.id, text: `${t.name} (${t.id})` });
    }
    return opts;
  });

  protected readonly roleDropdownOptions = computed(() => [
    { value: 'admin', text: 'Admin (ผู้ดูแลระบบ)' },
    { value: 'executive', text: 'Executive (ผู้บริหาร)' },
    { value: 'manager', text: 'Manager (ผู้จัดการฝ่าย)' },
    { value: 'lead', text: 'Lead (หัวหน้าทีม)' },
    { value: 'member', text: 'Member (พนักงานทั่วไป)' },
  ]);

  protected readonly levelDropdownOptions = computed(() => [
    { value: 'Senior', text: 'Senior' },
    { value: 'Mid', text: 'Mid-Level' },
    { value: 'Junior', text: 'Junior' },
    { value: 'FirstMonth', text: 'First Month' },
  ]);

  protected readonly trackDropdownOptions = computed(() => [
    { value: 'Implement', text: 'Implement (IMP)' },
    { value: 'RD', text: 'R&D (RND)' },
    { value: 'QA', text: 'QA (ทดสอบระบบ)' },
    { value: 'UXBA', text: 'UX/BA' },
    { value: 'SUP', text: 'Support' },
    { value: 'INFRA', text: 'Infra / DevOps' },
  ]);

  protected readonly allTeams = computed(() => this.scorecard.teams());
  private readonly routePersonId = toSignal(this.route.paramMap.pipe(map((params) => params.get('personId') ?? '')), {
    initialValue: this.route.snapshot.paramMap.get('personId') ?? '',
  });
  protected readonly isMine = computed(
    () =>
      this.route.snapshot.data['scope'] === 'mine' ||
      (this.isHubOls && effectiveRole() === 'member'),
  );
  protected readonly personId = computed(() => {
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    if (this.isMine()) {
      return selfId;
    }
    const fromRoute = this.routePersonId();
    if (fromRoute) {
      return fromRoute;
    }
    return this.workspace.personId() || selfId;
  });

  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
    labelRotation: -35,
  };
  protected readonly indexAxis = {
    minimum: 0,
    maximum: 100,
    title: 'ดัชนีของคนนี้',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly mdAxis = {
    title: 'MD',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly countAxis = {
    title: 'ครั้ง',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly radarXAxis = {
    valueType: 'Category' as const,
    labelStyle: this.axisFont,
  };
  protected readonly radarYAxis = {
    minimum: 0,
    maximum: 100,
    interval: 20,
    labelStyle: this.axisFont,
    lineStyle: { width: 0 },
  };
  protected readonly piePalette = computed(() => prismChartPalette(this.theme.isDark()));

  protected readonly radarChartOptions: SfChartOptions = {
    height: '400px',
    exportable: true,
    fullscreenable: true,
    enableAnimation: true,
    legend: { visible: true, position: 'Bottom', alignment: 'Center', textStyle: this.axisFont },
    tooltip: { enable: true, shared: false, enableMarker: true, format: '${series.name}: <b>${point.y}</b>' },
  };
  protected readonly commonChartOptions: SfChartOptions = {
    height: '300px',
    exportable: true,
    fullscreenable: true,
    zoomable: true,
    crosshair: true,
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: { enable: true, shared: true, enableMarker: true, header: '${point.x}', format: '${series.name}: <b>${point.y}</b>' },
  };
  protected readonly qualityChartOptions: SfChartOptions = { ...this.commonChartOptions, height: '280px' };
  protected readonly scatterOptions: SfChartOptions = {
    ...this.commonChartOptions,
    height: '300px',
    tooltip: { enable: true, shared: false, header: '', format: '${point.tooltip}' },
  };
  protected readonly waterfallOptions: SfChartOptions = {
    ...this.commonChartOptions,
    height: '300px',
    margin: { top: 36, right: 28, bottom: 8, left: 4 },
    legend: { visible: false },
    tooltip: { enable: true, shared: false, format: '${point.x}: <b>${point.y}</b>' },
  };

  private readonly ownTickets = computed(() =>
    this.scorecard.tickets().filter((ticket) => ticket.assigneeId === this.personId()),
  );
  protected readonly personScatter = computed(() => accuracyScatterPoints(this.ownTickets()));
  protected readonly personWaterfall = computed(() => scoreWaterfall(this.ownTickets()));
  protected readonly scatterSeries = computed<SfChartSeriesConfig[]>(() => scatterBandSeries(this.personScatter()));
  protected readonly waterfallSeries = computed<SfChartSeriesConfig[]>(() =>
    scorePartWaterfallSeries(this.personWaterfall().points),
  );
  protected readonly scatterXAxis = {
    valueType: 'Double' as const,
    title: 'Estimate (MD)',
    minimum: 0,
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorGridLines: { width: 1, dashArray: '4,4' },
  };
  protected readonly scatterYAxis = computed(() => {
    const peak = this.personScatter().reduce((max, point) => Math.max(max, point.ratio), 0);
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
  protected readonly waterfallYAxis = {
    minimum: 0,
    maximum: 100,
    interval: 20,
    title: 'คะแนน',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
    majorGridLines: { width: 1, dashArray: '4,4' },
  };

  protected readonly selfTrendSeries = computed<SfChartSeriesConfig[]>(() => {
    const trend = this.view().trend;
    return [
      { type: 'Line', dataSource: trend, xName: 'month', yName: 'index', name: 'ดัชนีของตัวเอง', width: 2.5, fill: '#4c68e5', marker: { visible: true, width: 7, height: 7, shape: 'Circle', isFilled: true } },
      { type: 'Line', dataSource: trend, xName: 'month', yName: 'target', name: 'เป้า 75', width: 2, fill: '#f0b429', dashArray: '6,4', marker: { visible: true, width: 8, height: 8, shape: 'Diamond', isFilled: true, fill: '#f0b429', border: { width: 1, color: '#f0b429' } } },
      { type: 'Line', dataSource: this.olsTrendData(), xName: 'month', yName: 'ols', name: 'แนวโน้ม OLS (Slope)', width: 2, dashArray: '5,5', fill: '#a855f7' },
    ];
  });

  protected readonly effortSeries = computed<SfChartSeriesConfig[]>(() => {
    const bars = this.view().effortBars;
    return [
      { type: 'Column', dataSource: bars, xName: 'label', yName: 'estimateMd', name: 'Estimate MD', fill: '#2746b3', columnWidth: 0.45, cornerRadius: { topLeft: 4, topRight: 4 } },
      { type: 'Column', dataSource: bars, xName: 'label', yName: 'actualMd', name: 'Actual MD', fill: '#0d9488', columnWidth: 0.45, cornerRadius: { topLeft: 4, topRight: 4 } },
    ];
  });

  protected readonly qualitySeries = computed<SfChartSeriesConfig[]>(() => {
    const bars = this.view().qualityBars;
    return [
      { type: 'Column', dataSource: bars, xName: 'label', yName: 'reviewRounds', name: 'รอบรีวิว', fill: '#7c3aed', columnWidth: 0.45, cornerRadius: { topLeft: 4, topRight: 4 } },
      { type: 'Column', dataSource: bars, xName: 'label', yName: 'reopenCount', name: 'Reopen', fill: '#e11d48', columnWidth: 0.45, cornerRadius: { topLeft: 4, topRight: 4 } },
    ];
  });

  protected readonly mdCompSeries = computed<SfChartSeriesConfig[]>(() => {
    const pts = this.mdComposition();
    return [
      { type: 'StackingArea', dataSource: pts, xName: 'month', yName: 'plannedMd', name: 'Planned (ในแผน)', fill: '#2746b3', opacity: 0.85 },
      { type: 'StackingArea', dataSource: pts, xName: 'month', yName: 'unplannedGeneralMd', name: 'Unplanned ทั่วไป', fill: '#0d9488', opacity: 0.85 },
      { type: 'StackingArea', dataSource: pts, xName: 'month', yName: 'mdMandateMd', name: '⚡ MD Mandate (สั่งตรง)', fill: '#f59e0b', opacity: 0.9 },
    ];
  });

  protected readonly radarSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.competencyRadarData();
    return [
      { type: 'Radar', drawType: 'Line', dataSource: data, xName: 'dimension', yName: 'personScore', name: 'ผลงานตนเอง', width: 2.5, fill: '#0d9488', marker: { visible: true, width: 6, height: 6, fill: '#0d9488' } },
      { type: 'Radar', drawType: 'Line', dataSource: data, xName: 'dimension', yName: 'teamAvg', name: 'เกณฑ์มาตรฐาน', width: 2, dashArray: '4,4', fill: '#7c3aed', marker: { visible: true, width: 5, height: 5, fill: '#7c3aed' } },
    ];
  });

  protected readonly slipDonutOptions = computed<SfDonutChartOptions>(() => {
    const total = this.view().slipShare.reduce((sum, row) => sum + row.y, 0);
    return {
      height: '280px',
      innerRadius: '62%',
      radius: '80%',
      centerLabel: `${total}<br>ใบ`,
      palettes: this.piePalette(),
      legend: { visible: true, position: 'Bottom', alignment: 'Center', textStyle: this.axisFont },
      tooltip: { enable: true, format: '${point.x}: <b>${point.y}</b>' },
      exportable: true,
    };
  });

  protected readonly categoryDonutOptions = computed<SfDonutChartOptions>(() => {
    const total = this.view().categoryShare.reduce((sum, row) => sum + row.y, 0);
    const rounded = Math.round(total * 10) / 10;
    return {
      height: '280px',
      innerRadius: '62%',
      radius: '80%',
      centerLabel: `${rounded}<br>MD`,
      palettes: this.piePalette(),
      legend: { visible: true, position: 'Bottom', alignment: 'Center', textStyle: this.axisFont },
      tooltip: { enable: true, format: '${point.x}: <b>${point.y}</b>' },
      exportable: true,
    };
  });

  protected readonly openWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'ใบ', width: 110, cellType: 'ticket-link' },
    { field: 'title', headerText: 'เรื่อง', width: 190 },
    { field: 'type', headerText: 'ประเภท', width: 100, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 75, cellType: 'badge' },
    { field: 'status', headerText: 'สถานะ', width: 120, cellType: 'badge' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 75, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'dueOnLabel', headerText: 'วันส่ง', width: 105, cellType: 'date' },
    { field: 'unplannedLabel', headerText: 'แผน', width: 95, cellType: 'badge' },
  ];
  protected readonly openWorkAggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'estimateMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
  ];
  protected readonly closedWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'ใบ', width: 110, cellType: 'ticket-link' },
    { field: 'title', headerText: 'เรื่อง', width: 180 },
    { field: 'type', headerText: 'ประเภท', width: 100, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 75, cellType: 'badge' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 75, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 80, textAlign: 'Right', cellType: 'metric', format: 'N2' },
    { field: 'weekOffsetLabel', headerText: 'สัปดาห์', width: 105, cellType: 'badge' },
    { field: 'reviewRounds', headerText: 'รีวิว', width: 75, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 75, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'score', headerText: 'คะแนน', width: 85, textAlign: 'Right', cellType: 'score' },
  ];
  protected readonly closedWorkAggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'actualMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
    { field: 'score', type: 'Average', format: 'N1', prefix: 'เฉลี่ย ' },
  ];
  protected readonly workGridOptions: SfGridOptions = listGridOptions({
    excelExport: true,
  });

  protected readonly view = computed(() => {
    const person = this.scorecard.roster().find((item) => item.id === this.personId());
    return personDashboard(person, this.scorecard.tickets(), {
      weights: trackWeights(),
      quota: person ? weeklyQuotas()[person.level] : undefined,
      serverScore: person ? this.scorecard.serverPersonScoreFor(person.id) : undefined,
    });
  });

  protected readonly personPickerOptions = computed(() =>
    this.workspace
      .applyToPeople(this.scorecard.people())
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'))
      .map((p) => ({ value: p.id, text: `${p.nickname} · ${p.role || p.track}` })),
  );

  protected readonly hasQualityActivity = computed(() =>
    this.view().qualityBars.some((b) => b.reviewRounds > 0 || b.reopenCount > 0),
  );

  protected readonly mdComposition = computed(() =>
    mdCompositionTrend(this.scorecard.tickets(), this.personId()),
  );

  // ==========================================
  // 6-Dimensional Competency Radar Data
  // ==========================================
  protected readonly competencyRadarData = computed(() => {
    const v = this.view();
    const rows = this.scorecard.personRows();
    const myRow = rows.find((r) => r.id === this.personId());

    // 1. On-Time Delivery
    const closed = v.closedWork;
    const onTimeCount = closed.filter((w) => w.weekOffsetLabel === 'ตรงสัปดาห์').length;
    const myOnTime = closed.length > 0 ? Math.round((onTimeCount / closed.length) * 100) : 0;
    const teamOnTime = 80;

    // 2. Estimation Accuracy
    let myAccuracy = 0;
    if (v.effortBars.length > 0) {
      const accRatios = v.effortBars.map((e) => Math.min(1, (e.estimateMd || 1) / (e.actualMd || 1)));
      myAccuracy = Math.round((accRatios.reduce((s, r) => s + r, 0) / accRatios.length) * 100);
    }
    const teamAccuracy = 80;

    // 3. DoD First-Time Right Quality
    const qualityOk = closed.filter((w) => w.reviewRounds <= 1 && w.reopenCount === 0).length;
    const myQuality = closed.length > 0 ? Math.round((qualityOk / closed.length) * 100) : 0;
    const teamQuality = 80;

    // 4. Quota Fulfillment
    const myQuotaPct = Math.min(100, Math.round(myRow ? myRow.planRawPct : 0));
    const teamQuotaPct = rows.length > 0
      ? Math.min(100, Math.round(rows.reduce((s, r) => s + r.planRawPct, 0) / rows.length))
      : 80;

    // 5. Peer Review & Team Handoff
    const myPeer = Math.min(100, Math.round(myRow ? myRow.weighted : 0));
    const teamPeer = rows.length > 0
      ? Math.min(100, Math.round(rows.reduce((s, r) => s + r.weighted, 0) / rows.length))
      : 80;

    // 6. Spike Research & AI Innovation
    const mySpike = Math.min(100, Math.round(myRow && myRow.sidePct > 0 ? Math.min(100, myRow.sidePct * 3) : 0));
    const teamSpike = rows.length > 0
      ? Math.min(100, Math.round(rows.reduce((s, r) => s + Math.min(100, r.sidePct * 3), 0) / rows.length))
      : 75;

    return [
      { dimension: 'ส่งตรง (On-Time)', personScore: myOnTime, teamAvg: teamOnTime },
      { dimension: 'แม่นยำ (Accuracy)', personScore: myAccuracy, teamAvg: teamAccuracy },
      { dimension: 'คุณภาพส่งมอบ', personScore: myQuality, teamAvg: teamQuality },
      { dimension: 'โควตา (Quota)', personScore: myQuotaPct, teamAvg: teamQuotaPct },
      { dimension: 'รีวิวโค้ด (Peer)', personScore: myPeer, teamAvg: teamPeer },
      { dimension: 'AI & นวัตกรรม', personScore: mySpike, teamAvg: teamSpike },
    ];
  });

  protected readonly prevPerson = computed(() => {
    if (this.isMine()) return null;
    const list = this.workspace.applyToPeople(this.scorecard.people());
    const currId = this.personId();
    const idx = list.findIndex((p) => p.id === currId);
    if (idx > 0) {
      return list[idx - 1];
    }
    return null;
  });

  protected readonly nextPerson = computed(() => {
    if (this.isMine()) return null;
    const list = this.workspace.applyToPeople(this.scorecard.people());
    const currId = this.personId();
    const idx = list.findIndex((p) => p.id === currId);
    if (idx >= 0 && idx < list.length - 1) {
      return list[idx + 1];
    }
    return null;
  });

  protected readonly olsTrendData = computed<OlsDataPoint[]>(() => {
    const trend = this.view().trend;
    const n = trend.length;
    if (n < 2) {
      return trend.map((p) => ({ month: p.month, ols: p.index }));
    }
    const values = trend.map((p) => p.index);
    const meanX = (n - 1) / 2;
    const meanY = values.reduce((sum, v) => sum + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const dx = i - meanX;
      num += dx * (values[i] - meanY);
      den += dx * dx;
    }
    const slope = den === 0 ? 0 : num / den;
    const intercept = meanY - slope * meanX;
    return trend.map((p, i) => ({
      month: p.month,
      ols: Math.round((intercept + slope * i) * 10) / 10,
    }));
  });

  protected readonly olsSummary = computed<OlsSummaryInfo | null>(() => {
    const trend = this.view().trend;
    const n = trend.length;
    if (n < 2) {
      return null;
    }
    const values = trend.map((p) => p.index);
    const meanX = (n - 1) / 2;
    const meanY = values.reduce((sum, v) => sum + v, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      const dx = i - meanX;
      num += dx * (values[i] - meanY);
      den += dx * dx;
    }
    const rawSlope = den === 0 ? 0 : num / den;
    const slope = Math.round(rawSlope * 10) / 10;
    const sign = slope > 0 ? '+' : '';
    let badgeClass = 'e-badge-info';
    let note = 'เสถียร';
    if (slope >= 1.0) {
      badgeClass = 'e-badge-success';
      note = 'พัฒนาขึ้นต่อเนื่อง';
    } else if (slope <= -1.0) {
      badgeClass = 'e-badge-danger';
      note = 'แนวโน้มลดลง เฝ้าระวัง';
    }
    return {
      slope,
      text: `${sign}${slope}/เดือน (${note})`,
      badgeClass,
    };
  });

  // AI Coach 1-on-1 Dialogue state
  protected readonly aiPrompt = signal('');
  protected readonly aiInputText = signal('');
  protected readonly aiResponse = signal<string | null>(null);
  protected readonly aiLoading = signal(false);
  protected readonly aiProvider = signal<string | null>(null);
  protected readonly aiError = signal<string | null>(null);
  private aiSpeechBase = '';

  constructor() {
    effect(() => {
      void this.personId();
      this.aiResponse.set(null);
      this.aiError.set(null);
      this.aiPrompt.set('');
    });
  }

  protected readonly speechButtonSettings = defaultThaiSpeechButtonSettings;
  protected readonly speechTooltipSettings = {
    content: 'พูดคำถามเป็นภาษาไทย (ต้องอนุญาตไมโครโฟน)',
    stopContent: 'หยุดฟัง',
  };

  protected onAiSpeechStart(): void {
    this.aiSpeechBase = this.aiInputText().trim();
    this.aiError.set(null);
  }

  protected onAiSpeechTranscript(args: TranscriptChangedEventArgs): void {
    this.aiInputText.set(mergeSpeechTranscript(this.aiSpeechBase, String(args.transcript ?? '')));
  }

  protected onAiSpeechError(args: { error?: string }): void {
    this.aiError.set(speechErrorMessageTh(args.error));
  }

  protected async askAi(promptText?: string): Promise<void> {
    const p = (promptText ?? this.aiInputText()).trim();
    if (!p || this.aiLoading()) return;
    this.aiPrompt.set(p);
    this.aiLoading.set(true);
    this.aiError.set(null);
    try {
      const res = await this.api.getAiCoachSummary(this.personId(), p);
      if (res.ok) {
        this.aiResponse.set(res.summary);
        this.aiProvider.set(res.provider);
      } else {
        this.aiError.set('ไม่สามารถสร้างบทวิเคราะห์ได้');
      }
    } catch (err: any) {
      this.aiError.set(err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อระบบ AI Coach');
    } finally {
      this.aiLoading.set(false);
    }
  }

  protected clearAi(): void {
    this.aiResponse.set(null);
    this.aiPrompt.set('');
    this.aiInputText.set('');
    this.aiError.set(null);
  }

  protected openManageDialog(): void {
    const p = this.currentPerson();
    if (!p) return;
    this.manageAccess.set(p.access ?? 'member');
    this.manageLevel.set(p.level ?? 'Mid');
    this.manageTrack.set(p.track ?? 'Implement');
    this.manageTeamId.set(p.teamId ?? '');
    this.manageManagerId.set(p.managerId ?? '');
    this.manageGitlab.set(p.gitlabUsername ?? '');
    this.manageOpId.set(p.openprojectUserId ? String(p.openprojectUserId) : '');
    this.manageActive.set(p.active ?? true);
    this.manageAllowedTeams.set([...(p.allowedTeams ?? [])]);
    this.manageTab.set('profile');
    this.manageFollowMyProject.set(false);
    this.manageAccessInfo.set(null);
    this.manageDialogOpen.set(true);
    void this.loadManageAccessInfo(p.id);
  }

  private async loadManageAccessInfo(personId: string): Promise<void> {
    try {
      const res = await this.api.getPersonAccessFromRoles(personId);
      if (!res.ok || !res.derived || this.personId() !== personId) return;
      this.manageAccessInfo.set({
        source: res.accessSource ?? 'myproject',
        derivedAccess: res.derived.access,
        fromRole: res.derived.fromRole,
      });
    } catch {
      // The editor works without it; only the hint is missing.
    }
  }

  protected onManageAccessChange(value: AccessRole): void {
    this.manageAccess.set(value);
    const info = this.manageAccessInfo();
    if (!info || value !== info.derivedAccess) this.manageFollowMyProject.set(false);
  }

  protected useMyProjectAccess(): void {
    const info = this.manageAccessInfo();
    if (!info) return;
    this.manageAccess.set(info.derivedAccess);
    this.manageFollowMyProject.set(true);
  }

  protected closeManageDialog(): void {
    this.manageDialogOpen.set(false);
  }

  protected toggleAllowedTeam(teamId: string): void {
    const cur = this.manageAllowedTeams();
    if (cur.includes(teamId)) {
      this.manageAllowedTeams.set(cur.filter((id) => id !== teamId));
    } else {
      this.manageAllowedTeams.set([...cur, teamId]);
    }
  }

  protected async saveManagePerson(): Promise<void> {
    const id = this.personId();
    if (!id || this.manageSaving()) return;
    this.manageSaving.set(true);
    try {
      const opIdNum = this.manageOpId().trim() ? parseInt(this.manageOpId().trim(), 10) : null;
      const res = await this.api.updatePersonAccess(id, {
        access: this.manageAccess(),
        level: this.manageLevel(),
        track: this.manageTrack(),
        teamId: this.manageTeamId() || null,
        managerId: this.manageManagerId() || null,
        gitlabUsername: this.manageGitlab().trim() || null,
        openprojectUserId: isNaN(opIdNum as number) ? null : opIdNum,
        active: this.manageActive(),
        allowedTeams: this.manageAllowedTeams(),
        ...(this.manageFollowMyProject() ? { accessSource: 'myproject' as const } : {}),
      });
      if (res.ok) {
        this.notice.success(`บันทึกข้อมูลและสิทธิ์ของ ${this.view().name} เรียบร้อยแล้ว`);
        const p = this.currentPerson();
        if (p) {
          this.scorecard.updatePersonLocal({
            ...p,
            access: res.person?.access ?? this.manageAccess(),
            ...(res.person?.accessSource ? { accessSource: res.person.accessSource } : {}),
            level: this.manageLevel(),
            track: this.manageTrack(),
            teamId: this.manageTeamId() || null,
            managerId: this.manageManagerId() || null,
            gitlabUsername: this.manageGitlab().trim() || null,
            openprojectUserId: isNaN(opIdNum as number) ? null : opIdNum,
            active: this.manageActive(),
            allowedTeams: this.manageAllowedTeams(),
          });
        }
        this.manageDialogOpen.set(false);
      } else {
        this.notice.error(res.message || 'ไม่สามารถบันทึกข้อมูลพนักงานได้');
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ');
    } finally {
      this.manageSaving.set(false);
    }
  }

  protected goToPerson(id: string): void {
    if (this.isHubOls) {
      this.workspace.setPerson(id);
      return;
    }
    void this.router.navigate(['/people', id]);
  }

  // Charts are split over two tabs so the page stays short (was ~5,250px desktop / ~8,450px mobile).
  protected readonly sectionTab = signal<'charts' | 'mix' | 'work' | 'rubric'>('charts');
  protected readonly sectionTabOptions = computed<FilterChipOption[]>(() => [
    { id: 'charts', label: 'แนวโน้ม & คะแนน' },
    { id: 'mix', label: 'สัดส่วนงาน & คุณภาพ' },
    {
      id: 'work',
      label: 'รายการใบงาน',
      count: this.view().openCount + this.view().closedCount,
    },
    { id: 'rubric', label: 'องค์ประกอบ KPI & สูตร', count: this.view().kpis.length },
  ]);

  protected setSectionTab(id: string): void {
    if (id === 'charts' || id === 'mix' || id === 'work' || id === 'rubric') {
      this.sectionTab.set(id);
    }
  }

  protected back(): void {
    void this.router.navigate([this.isMine() ? '/me' : '/workspace/people']);
  }
}
