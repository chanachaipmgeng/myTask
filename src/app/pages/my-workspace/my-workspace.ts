import { withoutOlderClosed } from '../../../../shared/domain/closed-window';
import { pageName } from '../../core/page-name';
import { WORKFLOW_STATUS_LABEL_TH } from '../../../../shared/domain/project-work';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { currentViewer, effectiveRole, trackWeights, weeklyQuotas } from '../../core/admin-settings';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { countTicketBrowseStatuses, ticketMatchesBrowseStatus } from '../../core/ticket-browse';
import { buildAnalyticsReport } from '../../core/analytics';
import { personDashboard } from '../../core/person-dashboard';
import { Ticket, normalizeTrack } from '../../core/models';
import { ApiClient } from '../../core/api-client';
import { AssigneeChangeService } from '../../core/assignee-change.service';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { isOnHold, todayInBangkok } from '../../core/workflow';
import { OVERDUE_RULE_HINT, overdueAgeOf, STALE_OVERDUE_DAYS } from '../../core/work-views';
import { weekLoadFor } from '../../core/capacity';
import { workflowStageHexColor } from '../../shared/ui/palette';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { ChartDrillService, ChartPointArgs, chartPointIndex } from '../../core/chart-drill.service';
import { AiAssistantService } from '../../core/ai-assistant.service';
import {
  AssigneeButtonComponent,
  FilterChipOption,
  FilterChipsComponent,
  formatDateOnly,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  SectionCardComponent,
  StatusBadgeComponent,
  LoadingSkeletonComponent,
  TicketBrowseBarComponent,
  workflowStatusToneMap,
} from '../../shared/ui';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import {
  SfGridAggregate,
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfTimelineComponent } from '../../shared/sf/sf-timeline/sf-timeline';
import type { DeliveryTimelineTone } from '../../core/delivery-timeline';
import type { HeldTicketsResponse } from '../../../../shared/domain/ticket-owner';
import { HeldTicketsComponent } from './held-tickets/held-tickets';

interface ActivityEventItem {
  id: string;
  ticketId: string;
  timeLabel: string;
  title: string;
  sublabel: string;
  tone: 'emerald' | 'violet' | 'info' | 'danger' | 'primary';
  iconCss: string;
}

interface SmartCoachReply {
  query: string;
  headline: string;
  detail: string;
  ticketId?: string;
  route?: string;
  routeLabel?: string;
}

@Component({
  selector: 'app-my-workspace',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssigneeButtonComponent,
    SfButtonComponent,
    SfTooltipComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    KpiStatCardComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    FilterChipsComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfMessageComponent,
    LoadingSkeletonComponent,
    SfTimelineComponent,
    HeldTicketsComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './my-workspace.html',
  styleUrl: './my-workspace.scss',
})
export class MyWorkspacePage {
  protected readonly pageName = pageName;
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  private readonly aiAssistant = inject(AiAssistantService);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);
  protected readonly browse = inject(TicketBrowseState);

  protected openAiCopilot(): void {
    this.aiAssistant.open.set(true);
  }

  constructor() {
    this.browse.peopleScope.set('mine');
    this.browse.status.set('all');
    const saves = inject(AssigneeChangeService).saves;
    effect(() => {
      saves();
      void this.scorecard.whenReady().then(() => this.loadHeld());
    });
  }

  /** Tickets this person holds to check for somebody else; null until loaded. */
  protected readonly held = signal<HeldTicketsResponse | 'failed' | null>(null);
  protected readonly heldCount = computed(() => {
    const held = this.held();
    return held && held !== 'failed' ? held.total : 0;
  });

  private async loadHeld(): Promise<void> {
    if (!this.scorecard.usingApi()) {
      this.held.set({ total: 0, rows: [] });
      return;
    }
    try {
      this.held.set(await this.api.getHeldTickets());
    } catch {
      this.held.set('failed');
    }
  }

  protected readonly activeTab = signal<'bento' | 'open' | 'held' | 'closed' | 'trend'>('bento');
  protected readonly coachQuery = signal('');
  protected readonly coachReply = signal<SmartCoachReply | null>(null);
  protected readonly revealedAgendaId = signal<string | null>(null);

  protected readonly quickPrompts = [
    'งานไหนเสี่ยงสุด',
    'สรุปคะแนนฉัน',
    'โควตาคงเหลือ',
    'เปิดบอร์ด',
  ] as const;

  protected readonly tabOptions = computed<FilterChipOption[]>(() => [
    { id: 'bento', label: 'ภาพรวม' },
    { id: 'open', label: 'งานที่เปิด', count: this.openRows().length },
    { id: 'held', label: 'ถือไว้ตรวจ', count: this.heldCount() },
    { id: 'closed', label: 'คะแนนตอนปิด', count: this.closedRows().length },
    { id: 'trend', label: 'แนวโน้มดัชนี' },
  ]);

  protected setActiveTab(id: string): void {
    if (id === 'bento' || id === 'open' || id === 'held' || id === 'closed' || id === 'trend') {
      this.activeTab.set(id);
      if (id === 'held') void this.loadHeld();
    }
  }

  protected readonly role = effectiveRole;
  protected readonly axisFont = { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' };
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly indexAxis = {
    minimum: 0,
    maximum: 100,
    title: 'ดัชนีพัฒนาของฉัน',
    titleStyle: this.axisFont,
    labelStyle: this.axisFont,
    majorTickLines: { width: 0 },
    lineStyle: { width: 0 },
  };
  protected readonly trendSeries = computed<SfChartSeriesConfig[]>(() => [
    {
      type: 'Line',
      dataSource: this.view().trend,
      xName: 'month',
      yName: 'index',
      name: 'ดัชนีของฉัน',
      width: 2.5,
      fill: '#6382f6',
      marker: { visible: true, width: 7, height: 7, shape: 'Circle', isFilled: true },
    },
    {
      type: 'Line',
      dataSource: this.view().trend,
      xName: 'month',
      yName: 'target',
      name: 'เป้ามาตรฐาน 75',
      width: 2,
      fill: '#f59e0b',
      dashArray: '6,4',
      marker: {
        visible: true,
        width: 8,
        height: 8,
        shape: 'Diamond',
        isFilled: true,
        fill: '#f59e0b',
        border: { width: 1, color: '#f59e0b' },
      },
    },
  ]);
  protected readonly sparkXAxis = {
    valueType: 'Category' as const,
    visible: false,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly sparkYAxis = {
    minimum: 0,
    maximum: 100,
    visible: false,
    majorGridLines: { width: 0 },
    labelStyle: this.axisFont,
  };
  protected readonly sparkChartOptions: SfChartOptions = {
    height: '88px',
    legend: { visible: false },
    tooltip: {
      enable: true,
      shared: true,
      enableMarker: true,
      header: '${point.x}',
      format: '${series.name}: <b>${point.y}</b>',
    },
    enableAnimation: true,
    margin: { top: 6, right: 8, bottom: 4, left: 4 },
    motion: false,
  };
  protected readonly indexSpark = computed(() => {
    const trend = this.view().trend;
    const points = [
      ...trend.map((row) => ({ x: row.month, y: row.index })),
      { x: 'ปัจจุบัน', y: this.view().index },
    ];
    const series: SfChartSeriesConfig[] = [
      {
        type: 'SplineArea',
        dataSource: points,
        xName: 'x',
        yName: 'y',
        name: 'ดัชนี',
        fill: '#7c3aed',
        opacity: 0.35,
        width: 2.5,

        // Markers give every month a clickable point (opens the drill list).
        marker: { visible: true, width: 7, height: 7, fill: '#7c3aed', border: { width: 0 } },
      },
      {
        type: 'Line',
        dataSource: points.map((point) => ({ x: point.x, y: 75 })),
        xName: 'x',
        yName: 'y',
        name: 'เป้า 75',
        fill: '#f59e0b',
        width: 1.5,
        dashArray: '4,4',
      },
    ];
    return { series, count: points.length };
  });
  protected readonly trendChartOptions: SfChartOptions = {
    height: '280px',
    exportable: true,
    fullscreenable: true,
    exportFileName: 'my-self-trend',
    enableAnimation: true,
    legend: { visible: true, position: 'Top', alignment: 'Center', textStyle: this.axisFont },
    tooltip: {
      enable: true,
      shared: true,
      enableMarker: true,
      header: '${point.x}',
      format: '${series.name}: <b>${point.y}</b>',
    },
  };

  protected readonly openWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'รหัสใบงาน', width: 115, cellType: 'ticket-link' },
    { field: 'title', headerText: 'ชื่องาน / โมดูล', width: 200 },
    { field: 'type', headerText: 'ประเภท', width: 115, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 75, cellType: 'badge', textAlign: 'Center' },
    { field: 'status', headerText: 'สถานะ', width: 125, cellType: 'badge', toneMap: workflowStatusToneMap, filterLabels: WORKFLOW_STATUS_LABEL_TH },
    { field: 'priorityLabel', headerText: 'ความสำคัญ', width: 100, cellType: 'badge' },
    { field: 'estimateMd', headerText: 'ประมาณ (MD)', width: 90, textAlign: 'Right', format: 'N2', cellType: 'metric', suffix: ' MD' },
    { field: 'dueOnLabel', headerText: 'กำหนดส่ง', width: 115 },
    { field: 'unplannedLabel', headerText: 'ประเภทแผน', width: 108, cellType: 'badge' },
    { field: 'actions', headerText: 'จัดการ', width: 180, allowSorting: false },
  ];
  protected readonly openWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'my-open-work-grid-v3',
    height: '320',
  });
  protected readonly closedWorkColumns: SfGridColumn[] = [
    { field: 'id', headerText: 'ใบงาน', width: 110, cellType: 'ticket-link' },
    { field: 'title', headerText: 'เรื่อง', width: 'auto', minWidth: 150 },
    { field: 'type', headerText: 'ประเภท', width: 105, cellType: 'badge' },
    { field: 'size', headerText: 'ขนาด', width: 68, cellType: 'badge', textAlign: 'Center' },
    { field: 'estimateMd', headerText: 'ประมาณ', width: 76, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'actualMd', headerText: 'ใช้จริง', width: 78, textAlign: 'Right', format: 'N2', cellType: 'metric' },
    { field: 'weekOffsetLabel', headerText: 'สัปดาห์', width: 105, cellType: 'badge' },
    { field: 'reviewRounds', headerText: 'รีวิว', width: 72, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'reopenCount', headerText: 'ตีกลับ', width: 78, textAlign: 'Right', cellType: 'metric', format: 'N0' },
    { field: 'score', headerText: 'คะแนน', width: 88, textAlign: 'Right', cellType: 'score', format: 'N0' },
  ];
  protected readonly closedWorkAggregates: SfGridAggregate[] = [
    { field: 'id', type: 'Count', prefix: 'รวม ', suffix: ' ใบ' },
    { field: 'actualMd', type: 'Sum', format: 'N2', prefix: 'รวม ', suffix: ' MD' },
    { field: 'score', type: 'Average', format: 'N1', prefix: 'เฉลี่ย ' },
  ];
  protected readonly closedWorkGridOptions: SfGridOptions = listGridOptions({
    id: 'my-closed-work-grid',
    height: '320',
    excelExport: true,
    exportFileName: 'my-closed-work',
  });

  protected readonly selfId = computed(
    () => currentSession()?.person.id ?? currentViewer().id,
  );

  /** Open work plus what was closed this year; the app itself keeps the user's closed tickets for 365 days. */
  private readonly yearTickets = computed(() => withoutOlderClosed(this.scorecard.tickets(), todayInBangkok()));

  protected readonly statusCounts = computed(() =>
    countTicketBrowseStatuses(
      this.yearTickets().filter((ticket) => ticket.assigneeId === this.selfId()),
    ),
  );

  private readonly visibleIds = computed(() => {
    const status = this.browse.status();
    const ids = this.yearTickets()
      .filter((ticket) => ticket.assigneeId === this.selfId() && ticketMatchesBrowseStatus(ticket, status))
      .map((ticket) => ticket.id);
    return new Set(ids);
  });

  protected readonly openRows = computed(() =>
    this.view().openWork.filter((row) => this.visibleIds().has(row.id)),
  );

  protected readonly closedRows = computed(() =>
    this.view().closedWork.filter((row) => this.visibleIds().has(row.id)),
  );

  /** 5 most recently closed tickets with their score, for the «คะแนนตอนปิด» tab. */
  protected readonly recentClosed = computed(() => {
    const closedOnById = new Map(
      this.scorecard
        .tickets()
        .filter((ticket) => ticket.assigneeId === this.selfId())
        .map((ticket) => [ticket.id, ticket.closedOn ?? ''] as const),
    );
    return this.closedRows()
      .map((row) => {
        const closedOn = closedOnById.get(row.id) ?? '';
        return {
          id: row.id,
          title: row.title,
          closedOn,
          closedLabel: closedOn ? formatDateOnly(closedOn) : 'ไม่ระบุวันปิด',
          scoreLabel: row.score != null ? String(Math.round(row.score)) : '—',
        };
      })
      .sort((a, b) => b.closedOn.localeCompare(a.closedOn))
      .slice(0, 5);
  });

  protected onBrowseStatus(value: string): void {
    this.browse.setStatus(value);
  }

  protected readonly activePerson = computed(() => {
    const sess = currentSession();
    const id = sess?.person.id ?? currentViewer().id;
    return this.scorecard.roster().find((p) => p.id === id) ?? this.scorecard.roster()[0];
  });

  /** The index comes from the server's score for this year; offline it is the browser's own count over every loaded ticket. */
  protected readonly indexWindowNote = computed(() => {
    const person = this.activePerson();
    return person && this.scorecard.serverPersonScoreFor(person.id) ? 'ใบที่ปิดในปีนี้' : 'ใบที่ปิดทั้งหมดที่โหลดได้';
  });

  protected readonly view = computed(() => {
    const person = this.activePerson();
    return personDashboard(person, this.yearTickets(), {
      weights: trackWeights(),
      quota: person ? weeklyQuotas()[person.level] : undefined,
      serverScore: person ? this.scorecard.serverPersonScoreFor(person.id) : undefined,
      leaves: this.scorecard.leaves(),
    });
  });

  protected readonly analytics = computed(() =>
    buildAnalyticsReport(this.scorecard.roster(), this.yearTickets(), 'typescript-fallback', {
      leaves: this.scorecard.leaves(),
    }),
  );

  protected readonly myCoaching = computed(() => {
    const id = this.activePerson()?.id ?? '';
    return this.analytics().coachingInsights.find((item) => item.personId === id) ?? null;
  });

  /**
   * ใบที่ยังอยู่ในมือเจ้าของหน้า — ถ้าไม่ใช่สาย QA ใบที่ส่งเข้า Ready for QA / In QA แล้วถือว่าส่งมอบแล้ว
   * (Fair Cutoff วัดตรงเวลาที่จุดส่ง QA) ความช้าหลังจากนั้นเป็นคิว QA ดูที่ /work/handoff ไม่ใช่ความเสี่ยงของ Dev
   */
  private readonly isInMyHands = computed(() => {
    const isQa = normalizeTrack(this.activePerson()?.track) === 'QA';
    return (ticket: Ticket): boolean => {
      if (isQa) return true;
      const status = ticket.workflowStatus ?? 'In Progress';
      return status !== 'Ready for QA' && status !== 'In QA';
    };
  });

  /** My open tickets in hand by overdue age — the same rule as the work hub (`overdueAgeOf`). */
  private readonly overdueByAge = computed(() => {
    const personId = this.activePerson()?.id ?? '';
    const inMyHands = this.isInMyHands();
    const today = todayInBangkok();
    const recent = new Set<string>();
    const stale = new Set<string>();
    for (const ticket of this.scorecard.tickets()) {
      if (ticket.assigneeId !== personId || !inMyHands(ticket)) continue;
      const age = overdueAgeOf(ticket, today);
      if (age === 'recent') recent.add(ticket.id);
      else if (age === 'stale') stale.add(ticket.id);
    }
    return { recent, stale };
  });

  protected readonly overdueTicketIds = computed(() => this.overdueByAge().recent);

  protected readonly overdueCount = computed(() => this.overdueTicketIds().size);

  protected readonly overdueRuleHint = OVERDUE_RULE_HINT;
  protected readonly staleOverdueDays = STALE_OVERDUE_DAYS;

  /** Open tickets late for months: kept out of the risk count and listed to close or re-date. */
  protected readonly staleTickets = computed(() => {
    const ids = this.overdueByAge().stale;
    return this.myTickets().filter((t) => ids.has(t.id));
  });

  /** My open tickets waiting on QA, with the longest wait in calendar days since they reached QA. */
  protected readonly qaWait = computed(() => {
    const today = todayInBangkok();
    const tickets = this.myTickets().filter((t) => {
      if (t.closed) return false;
      const status = t.workflowStatus ?? 'In Progress';
      return status === 'Ready for QA' || status === 'In QA';
    });
    let oldestDays = 0;
    for (const t of tickets) {
      const since = (t.readyForQaAt ?? '').slice(0, 10);
      if (!since) continue;
      const days = Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000);
      if (days > oldestDays) oldestDays = days;
    }
    return { tickets, oldestDays };
  });

  /** Closed in the last 30 days with no actual MD: the accuracy score has nothing to compare. */
  protected readonly closedNoActualTickets = computed(() => {
    const today = todayInBangkok();
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    return this.myTickets().filter(
      (t) => t.closed && (t.closedOn ?? '').slice(0, 10) >= since && !((t.actualMd ?? 0) > 0),
    );
  });

  protected readonly hasActions = computed(
    () =>
      this.heldCount() > 0 ||
      this.qaWait().tickets.length > 0 ||
      this.closedNoActualTickets().length > 0 ||
      this.staleTickets().length > 0 ||
      this.openNoEstimateCount() > 0,
  );

  protected openQaWait(): void {
    const { tickets, oldestDays } = this.qaWait();
    this.chartDrill.openTickets('ใบที่รอ QA', tickets, {
      note: oldestDays > 0 ? `รอนานสุด ${oldestDays} วันนับจากวันเข้าพร้อมตรวจ` : undefined,
      emptyText: 'ไม่มีใบที่รอ QA',
    });
  }

  protected openClosedNoActual(): void {
    this.chartDrill.openTickets('ใบที่ปิดแล้วแต่ยังไม่ลงเวลาใช้จริง', this.closedNoActualTickets(), {
      note: 'ปิดใน 30 วันล่าสุด · ลงเวลาใช้จริงเพื่อให้คิดคะแนนความแม่นได้',
      emptyText: 'ลงเวลาครบแล้ว',
    });
  }

  protected openStale(): void {
    this.chartDrill.openTickets(`ใบค้างนาน (เลยกำหนดเกิน ${STALE_OVERDUE_DAYS} วัน)`, this.staleTickets(), {
      note: 'เปิดใบงานแล้วปิดใบที่จบแล้ว หรือให้หัวหน้าเลื่อนวันส่ง',
      emptyText: 'ไม่มีใบค้างนาน',
    });
  }

  protected readonly dueTodayCount = computed(() => {
    const personId = this.activePerson()?.id ?? '';
    const inMyHands = this.isInMyHands();
    let count = 0;
    for (const ticket of this.scorecard.tickets()) {
      if (ticket.closed || ticket.assigneeId !== personId || !inMyHands(ticket)) continue;
      if (ticket.workingDaysLeft === 0 && ticket.weekOffset <= 0) count++;
    }
    return count;
  });

  protected readonly myRisks = computed(() => {
    const id = this.activePerson()?.id ?? '';
    const inMyHands = this.isInMyHands();
    const byId = new Map(this.scorecard.tickets().map((ticket) => [ticket.id, ticket] as const));
    return this.analytics().deliveryRisks.filter((item) => {
      if (item.assigneeId !== id) return false;
      const ticket = byId.get(item.ticketId);
      if (ticket && !inMyHands(ticket)) return false;
      if (this.overdueByAge().stale.has(item.ticketId)) return false;
      return item.riskLevel === 'สูงมาก' || (item.workingDaysLeft !== null && item.workingDaysLeft < 0);
    });
  });

  protected readonly greetingLine = computed(() => {
    const hour = new Date().getHours();
    const salutation = hour < 12 ? 'สวัสดีตอนเช้า' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
    return `${salutation} ${this.view().name}`;
  });

  /** รหัสใบเปิดที่เลยกำหนด / ความเสี่ยงสูง / Blocked / Reopened — ใช้แหล่งเดียวร่วมกันทั้ง KPI และ Donut */
  protected readonly riskTicketIds = computed(() => {
    const personId = this.activePerson()?.id ?? '';
    const riskSet = new Set(this.overdueTicketIds());
    for (const r of this.myRisks()) {
      riskSet.add(r.ticketId);
    }
    const inMyHands = this.isInMyHands();
    for (const ticket of this.scorecard.tickets()) {
      if (ticket.closed || ticket.assigneeId !== personId || !inMyHands(ticket)) continue;
      const status = ticket.workflowStatus ?? 'In Progress';
      if (String(status) === 'Blocked' || status === 'Reopened') {
        riskSet.add(ticket.id);
      }
    }
    return riskSet;
  });

  protected readonly isDevTrack = computed(() =>
    ['RD', 'RND', 'QA', 'INFRA'].includes(normalizeTrack(this.activePerson()?.track)),
  );

  /** นับเฉพาะใบที่กำลังลงมือทำจริง (In Progress / Reopened) ไม่รวม Backlog, Code Review หรือ QA */
  protected readonly activeWipCount = computed(
    () =>
      this.view().openWork.filter(
        (item) => item.status === 'In Progress' || item.status === 'Reopened',
      ).length,
  );


  /** Active tickets still in hand this week: months-late and on-hold ones do not crowd the WIP limit. */
  protected readonly activeWipInHandCount = computed(() => {
    const stale = this.overdueByAge().stale;
    const ids = new Set(
      this.view()
        .openWork.filter((item) => item.status === 'In Progress' || item.status === 'Reopened')
        .map((item) => item.id),
    );
    return this.myTickets().filter((t) => ids.has(t.id) && !stale.has(t.id) && !isOnHold(t)).length;
  });

  /** How the «กำลังทำ» count splits across the donut slices, so the two read the same. */
  protected readonly activeWipHint = computed(() => {
    const active = this.view().openWork.filter(
      (item) => item.status === 'In Progress' || item.status === 'Reopened',
    );
    const riskIds = this.riskTicketIds();
    const staleIds = this.overdueByAge().stale;
    let onPlan = 0;
    let risk = 0;
    let stale = 0;
    for (const item of active) {
      const seg = overviewSegmentOf(item, riskIds, staleIds);
      if (seg === 'risk') risk++;
      else if (seg === 'stale') stale++;
      else onPlan++;
    }
    const parts = [`ตามแผน ${onPlan}`];
    if (risk > 0) parts.push(`เสี่ยง/เลยกำหนด ${risk}`);
    if (stale > 0) parts.push(`ค้างนาน ${stale}`);
    return `กำลังทำ ${active.length} ใบ: ${parts.join(' · ')} · เปิดค้างทั้งหมด ${this.view().openCount} ใบ`;
  });

  /** Agenda งานเปิดเรียงตามกำหนดส่ง + checklist ส่งมอบถัดไป */
  protected readonly dueAgenda = computed(() => {
    const personId = this.activePerson()?.id ?? '';
    const riskIds = this.riskTicketIds();
    return this.scorecard
      .tickets()
      .filter((ticket) => !ticket.closed && ticket.assigneeId === personId)
      .map((ticket) => {
        const dueKey = ticket.dueOn ?? ticket.firstDueOn ?? '';
        const status = ticket.workflowStatus ?? 'In Progress';
        const isHighRisk = riskIds.has(ticket.id);
        const isMedium = status === 'Code Review' || status === 'Ready for QA' || status === 'In QA';
        return {
          id: ticket.id,
          title: ticket.title?.trim() || ticket.module,
          status,
          estimateMd: ticket.estimateMd,
          dueKey,
          dueLabel: dueKey ? formatDateOnly(dueKey) : 'ยังไม่ระบุกำหนดส่ง',
          slipped: ticket.weekOffset > 0,
          weekOffset: ticket.weekOffset,
          priorityLevel: isHighRisk ? 'high' : isMedium ? 'medium' : 'normal',
          priorityText: isHighRisk ? 'ด่วน / เสี่ยง' : isMedium ? 'รอตรวจ / QA' : isOnHold(ticket) ? 'พักไว้' : 'กำลังทำ',
          nextAction: isOnHold(ticket) ? 'พักไว้ (On Hold) · เปลี่ยนสถานะเมื่อเริ่มทำต่อ' : nextDeliveryAction(status),
          checklist: deliveryChecklist(status, !!ticket.mrLink?.trim()),
        };
      })
      .sort((a, b) => {
        if (a.priorityLevel === 'high' && b.priorityLevel !== 'high') return -1;
        if (b.priorityLevel === 'high' && a.priorityLevel !== 'high') return 1;
        if (!a.dueKey && !b.dueKey) return a.id.localeCompare(b.id);
        if (!a.dueKey) return 1;
        if (!b.dueKey) return -1;
        return a.dueKey.localeCompare(b.dueKey) || a.id.localeCompare(b.id);
      });
  });

  private readonly todoFilterChoice = signal<'focus' | 'all' | null>(null);

  protected readonly focusTodoItems = computed(() => {
    const today = todayInBangkok();
    const limitDate = new Date(`${today}T00:00:00+07:00`);
    limitDate.setDate(limitDate.getDate() + 7);
    const limitKey = limitDate.toISOString().slice(0, 10);
    return this.dueAgenda().filter((item) => {
      if (item.dueKey && item.dueKey >= today && item.dueKey <= limitKey) return true;
      return item.weekOffset === 0;
    });
  });

  protected readonly todoFilter = computed<'focus' | 'all'>(() => {
    const chosen = this.todoFilterChoice();
    if (chosen) return chosen;
    return this.focusTodoItems().length > 0 ? 'focus' : 'all';
  });

  protected readonly todoFilterOptions = computed<FilterChipOption[]>(() => [
    { id: 'focus', label: 'วันนี้ & สัปดาห์นี้', count: this.focusTodoItems().length },
    { id: 'all', label: 'ค้างทั้งหมด', count: this.dueAgenda().length },
  ]);

  protected setTodoFilter(id: string): void {
    if (id === 'focus' || id === 'all') {
      this.todoFilterChoice.set(id);
    }
  }

  protected readonly dataState = this.scorecard.ticketsDataState;

  protected readonly topTodoItems = computed(() => {
    const source = this.todoFilter() === 'focus' ? this.focusTodoItems() : this.dueAgenda();
    return source.slice(0, 5);
  });

  protected readonly totalTaskCount = computed(() => this.view().openCount + this.view().closedCount);

  /** ใบเปิดของฉันที่อยู่ในกลุ่มเลยกำหนด / เสี่ยง — แหล่งเดียวของทั้งตัวเลข KPI และรายการเมื่อกด */
  private readonly overdueOrRiskTickets = computed(() => {
    const openIds = new Set(this.dueAgenda().map((item) => item.id));
    const riskIds = this.riskTicketIds();
    return this.myTickets().filter((t) => openIds.has(t.id) && riskIds.has(t.id));
  });

  protected readonly overdueOrRiskCount = computed(() => this.overdueOrRiskTickets().length);

  /**
   * This week's load and quota: the same rule as the sidebar card and the assignment queue
   * (tickets handed to QA, on hold or months overdue do not count; no estimate → size or 1 MD).
   */
  private readonly weekLoad = computed(() => {
    const person = this.activePerson();
    if (!person) return null;
    return weekLoadFor(person, this.scorecard.tickets(), weeklyQuotas(), this.scorecard.leaves(), todayInBangkok());
  });

  /** ใบเปิดที่ยังไม่มี Estimate — หักออกจากโควตาไม่ได้ จึงต้องบอกจำนวนให้เห็น ไม่ใช่เงียบ */
  protected readonly openNoEstimateCount = computed(
    () => this.view().openWork.filter((item) => !(item.estimateMd > 0)).length,
  );

  protected readonly quotaHint = computed(() => {
    const w = this.weekLoad();
    if (!w) return '';
    const quotaPart = w.offDays > 0 ? `ฐาน ${w.base} MD หักลา/วันหยุด ${w.offDays} วัน = ${w.net} MD` : `ฐาน ${w.base} MD`;
    const base =
      `${quotaPart} − งานในมือ ${w.count} ใบ ${w.md.toFixed(1)} MD − สำรอง 1 MD` +
      ' · ไม่นับใบที่ส่ง QA แล้ว ใบที่พักไว้ และใบค้างเกิน 90 วัน';
    return w.guessed > 0 ? `${base} · ${w.guessed} ใบไม่มี Est คิดตามขนาด (ไม่มีขนาดคิด 1 MD)` : base;
  });

  /** Quota left this week; negative when the load already exceeds it. */
  protected readonly freeMd = computed(() => this.weekLoad()?.freeMd ?? 0);

  protected readonly freeMdLabel = computed(() => {
    const free = this.freeMd();
    return free < 0 ? `เกิน ${Math.abs(free).toFixed(1)} MD` : `${free.toFixed(1)} MD`;
  });

  protected readonly closedProgressPct = computed(() => {
    const closed = this.view().closedCount;
    const total = this.totalTaskCount();
    return total > 0 ? Math.min(100, Math.round((closed / total) * 100)) : 100;
  });

  /** Breakdown สำหรับ Donut Chart (แยกตามสถานะงานจริงและงานเสี่ยง/เลยกำหนด) */
  protected readonly overviewSegments = computed(() => {
    const closed = this.view().closedCount;
    const agenda = this.dueAgenda();
    const riskIds = this.riskTicketIds();
    const staleIds = this.overdueByAge().stale;
    let inProgress = 0;
    let reviewQa = 0;
    let riskOverdue = 0;
    let stale = 0;
    let backlog = 0;

    for (const item of agenda) {
      const segment = overviewSegmentOf(item, riskIds, staleIds);
      if (segment === 'risk') {
        riskOverdue++;
      } else if (segment === 'stale') {
        stale++;
      } else if (segment === 'review') {
        reviewQa++;
      } else if (segment === 'progress') {
        inProgress++;
      } else {
        backlog++;
      }
    }

    const total = Math.max(1, closed + inProgress + reviewQa + riskOverdue + stale + backlog);
    const dark = this.theme.isDark();
    const rows = [
      { label: 'ปิดสมบูรณ์', count: closed, pct: Math.round((closed / total) * 100), color: workflowStageHexColor('Done', dark) },
      { label: 'กำลังพัฒนา (ตามแผน)', count: inProgress, pct: Math.round((inProgress / total) * 100), color: workflowStageHexColor('In Progress', dark) },
      { label: 'รอตรวจ / QA', count: reviewQa, pct: Math.round((reviewQa / total) * 100), color: workflowStageHexColor('In QA', dark) },
      { label: 'เสี่ยง / เลยกำหนด', count: riskOverdue, pct: Math.round((riskOverdue / total) * 100), color: workflowStageHexColor('Blocked', dark) },
    ];
    if (stale > 0) {
      rows.push({
        label: STALE_SLICE_LABEL,
        count: stale,
        pct: Math.round((stale / total) * 100),
        color: dark ? '#94a3b8' : '#475569',
      });
    }
    if (backlog > 0) {
      rows.push({
        label: 'รอเริ่ม',
        count: backlog,
        pct: Math.round((backlog / total) * 100),
        color: workflowStageHexColor('Backlog', dark),
      });
    }
    return rows;
  });

  /** Only real slices — with no tickets the template shows an empty state instead of a fake full ring. */
  protected readonly donutData = computed(() => this.overviewSegments().filter((s) => s.count > 0));

  protected readonly donutOptions = computed<SfDonutChartOptions>(() => ({
    height: '188px',
    innerRadius: '69%',
    radius: '92%',
    centerLabel: this.view().indexLabel,
    centerSubLabel: 'ดัชนีคะแนน',
    palettes: this.donutData().map((d) => d.color),
    legend: { visible: false },
    enableSmartLabels: false,
    tooltip: { enable: true, format: '${point.x}: <b>${point.y} ใบ</b>' },
    motion: 'none',
  }));

  // ==========================================
  // Chart drill-down: click a slice / point → the tickets behind it
  // ==========================================
  private readonly myTickets = computed(() => {
    const personId = this.activePerson()?.id ?? '';
    return this.yearTickets().filter((ticket) => ticket.assigneeId === personId);
  });

  /** Sorted yyyy-mm keys of my closed months — the same buckets as view().trend. */
  private readonly myClosedMonthKeys = computed(() =>
    [
      ...new Set(
        this.myTickets()
          .filter((t) => t.closed && t.closedOn)
          .map((t) => t.closedOn!.slice(0, 7)),
      ),
    ].sort(),
  );

  private closedInTrendMonth(index: number): Ticket[] {
    const key = this.myClosedMonthKeys()[index];
    return key ? this.myTickets().filter((t) => t.closed && t.closedOn?.startsWith(key)) : [];
  }

  protected onOverviewPointClick(args: ChartPointArgs): void {
    const seg = this.donutData()[chartPointIndex(args)];
    if (!seg) return;
    const segment = OVERVIEW_SEGMENT_BY_LABEL[seg.label];
    if (!segment) return;
    let tickets: Ticket[];
    if (segment === 'closed') {
      tickets = this.myTickets().filter((t) => t.closed);
    } else {
      const riskIds = this.riskTicketIds();
      const staleIds = this.overdueByAge().stale;
      const ids = new Set(
        this.dueAgenda()
          .filter((item) => overviewSegmentOf(item, riskIds, staleIds) === segment)
          .map((item) => item.id),
      );
      tickets = this.myTickets().filter((t) => ids.has(t.id));
    }
    this.chartDrill.openTickets(`งานของฉัน · ${seg.label}`, tickets);
  }

  /** The «กำลังทำ» KPI → the In Progress / Reopened tickets it counts. */
  protected openActiveWip(): void {
    const ids = new Set(
      this.view()
        .openWork.filter((item) => item.status === 'In Progress' || item.status === 'Reopened')
        .map((item) => item.id),
    );
    this.chartDrill.openTickets(
      'ใบที่กำลังทำ (In Progress / Reopened)',
      this.myTickets().filter((t) => ids.has(t.id)),
      { emptyText: 'ตอนนี้ไม่มีใบที่กำลังทำ' },
    );
  }

  /** The «ปิดสมบูรณ์แล้ว» KPI → my closed tickets (same set as view().closedCount). */
  protected openClosedTickets(): void {
    this.chartDrill.openTickets(
      'ใบที่ปิดสมบูรณ์แล้ว',
      this.myTickets().filter((t) => t.closed),
      { emptyText: 'ยังไม่มีใบที่ปิด' },
    );
  }

  /** The «เลยกำหนด / เสี่ยง» KPI → the open tickets it counts. */
  protected openOverdueOrRisk(): void {
    this.chartDrill.openTickets('ใบที่เลยกำหนด / เสี่ยง', this.overdueOrRiskTickets(), {
      emptyText: 'ไม่มีใบที่เลยกำหนดหรือเสี่ยง',
    });
  }

  protected onTrendPointClick(args: ChartPointArgs): void {
    const idx = chartPointIndex(args);
    const point = this.view().trend[idx];
    if (!point) return;
    this.chartDrill.openTickets(`ใบงานที่ปิดเดือน ${point.month}`, this.closedInTrendMonth(idx), {
      note: `ดัชนีเดือนนี้ ${point.index}`,
    });
  }

  /** Sparkline = trend months + «ปัจจุบัน» (score over all my closed tickets). */
  protected onSparkPointClick(args: ChartPointArgs): void {
    const idx = chartPointIndex(args);
    if (idx < 0) return;
    if (idx < this.view().trend.length) {
      this.onTrendPointClick(args);
      return;
    }
    this.chartDrill.openTickets(
      'ใบงานที่ปิดทั้งหมดของฉัน',
      this.myTickets().filter((t) => t.closed),
      { note: `ดัชนีปัจจุบัน ${this.view().indexLabel}` },
    );
  }

  /** Activity Timeline (5 เหตุการณ์ล่าสุดจากใบงานจริงของฉัน) */
  protected readonly activityFeed = computed<ActivityEventItem[]>(() => {
    const items: ActivityEventItem[] = [];

    for (const risk of this.myRisks().slice(0, 2)) {
      items.push({
        id: `risk-${risk.ticketId}`,
        ticketId: risk.ticketId,
        timeLabel: `เสี่ยง ${risk.riskScore}`,
        title: `${risk.ticketId} · ${risk.title}`,
        sublabel: risk.reasons[0] || `สถานะ ${risk.status} · เฝ้าระวังส่งมอบ`,
        tone: 'danger',
        iconCss: 'e-icons e-warning',
      });
    }

    for (const agenda of this.dueAgenda().slice(0, 2)) {
      if (items.some((x) => x.ticketId === agenda.id)) continue;
      items.push({
        id: `open-${agenda.id}`,
        ticketId: agenda.id,
        timeLabel: agenda.dueKey ? agenda.dueKey.slice(5) : 'เปิดอยู่',
        title: `${agenda.id} · ${agenda.title}`,
        sublabel: `${agenda.status} · ถัดไป: ${agenda.nextAction}`,
        tone: agenda.priorityLevel === 'medium' ? 'info' : 'violet',
        iconCss: agenda.priorityLevel === 'medium' ? 'e-icons e-check-box' : 'e-icons e-clock',
      });
    }

    for (const closed of this.view().closedWork.slice(0, 3)) {
      if (items.length >= 5) break;
      items.push({
        id: `closed-${closed.id}`,
        ticketId: closed.id,
        timeLabel: closed.score != null ? `ได้ ${Math.round(closed.score)} คะแนน` : 'ปิดงานแล้ว',
        title: `ปิดงาน ${closed.id} · ${closed.title}`,
        sublabel: `ใช้ ${closed.actualMd} / Est ${closed.estimateMd} MD · รีวิว ${closed.reviewRounds} รอบ`,
        tone: 'emerald',
        iconCss: 'e-icons e-check',
      });
    }

    return items.slice(0, 5);
  });

  protected activityTone(tone: ActivityEventItem['tone']): DeliveryTimelineTone {
    if (tone === 'emerald') return 'done';
    if (tone === 'danger') return 'warning';
    if (tone === 'violet' || tone === 'primary') return 'current';
    return 'info';
  }

  protected readonly activityTimelineItems = computed(() =>
    this.activityFeed().map((ev) => {
      const tone = this.activityTone(ev.tone);
      return {
        content: ev.title,
        oppositeContent: ev.timeLabel,
        dotCss: ev.iconCss,
        cssClass: `delivery-timeline__item is-${tone}`,
      };
    }),
  );

  protected openTicket(id: string, event?: Event): void {
    event?.stopPropagation();
    if (id) this.ticketDetail.open(id);
  }

  protected toggleAgendaChecklist(id: string, event: Event): void {
    event.stopPropagation();
    this.revealedAgendaId.update((cur) => (cur === id ? null : id));
  }

  protected checklistProgress(item: { checklist: DeliveryCheckItem[] }): string {
    const done = item.checklist.filter((check) => check.done).length;
    return `${done}/${item.checklist.length}`;
  }

  protected onCoachInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    this.coachQuery.set(target?.value ?? '');
  }

  protected runQuickPrompt(prompt: string): void {
    this.coachQuery.set(prompt);
    this.submitCoachPrompt();
  }

  protected clearCoachReply(): void {
    this.coachReply.set(null);
  }

  protected submitCoachPrompt(event?: Event): void {
    event?.preventDefault();
    const raw = this.coachQuery().trim();
    if (!raw) return;
    const q = raw.toLowerCase();

    if (q.includes('บอร์ด') || q.includes('kanban') || q.includes('board')) {
      void this.router.navigate(['/work/board']);
      return;
    }
    if (q.includes('ไทม์ไลน์') || q.includes('gantt')) {
      void this.router.navigate(['/work/timeline']);
      return;
    }
    if (q.includes('ols') || q.includes('วิเคราะห์')) {
      void this.router.navigate(['/insights/ols']);
      return;
    }

    if (q.includes('เสี่ยง') || q.includes('เลยกำหนด') || q.includes('overdue') || q.includes('ด่วน')) {
      const topRisk = this.myRisks()[0];
      if (topRisk) {
        this.coachReply.set({
          query: raw,
          headline: `พบงานเสี่ยงสูงสุด: ${topRisk.ticketId} (${topRisk.riskLevel} · ${topRisk.riskScore})`,
          detail: `${topRisk.title} — ${topRisk.reasons.join(' · ')}`,
          ticketId: topRisk.ticketId,
        });
      } else {
        this.coachReply.set({
          query: raw,
          headline: 'ยอดเยี่ยม! ตอนนี้ไม่มีใบงานเสี่ยงหรือเลยกำหนด',
          detail: `คุณถืองานค้าง ${this.view().openCount} ใบ และทุกใบยังอยู่ในกรอบเวลาปกติ`,
          route: '/work/board',
          routeLabel: 'เปิดบอร์ดงาน',
        });
      }
      this.coachQuery.set('');
      return;
    }

    if (q.includes('คะแนน') || q.includes('ดัชนี') || q.includes('score')) {
      const c = this.myCoaching();
      this.coachReply.set({
        query: raw,
        headline: `ดัชนีปัจจุบัน ${this.view().indexLabel} / เป้า ${this.view().target}`,
        detail: c
          ? `ตรงเวลา ${c.onTimePct}% · แม่นยำ ${c.estimationAccuracyPct}% · รีวิวรอบแรก ${c.firstPassPct}% (Slope ${c.trendSlope})`
          : `ปิดงานไปแล้ว ${this.view().closedCount} ใบในปีนี้`,
        route: '/insights/ols',
        routeLabel: 'ดูกราฟวิเคราะห์เต็ม',
      });
      this.coachQuery.set('');
      return;
    }

    if (q.includes('โควตา') || q.includes('quota') || q.includes('md') || q.includes('ว่าง')) {
      this.coachReply.set({
        query: raw,
        headline:
          this.freeMd() < 0
            ? `งานในมือเกินโควตาสัปดาห์นี้ ${Math.abs(this.freeMd()).toFixed(1)} MD`
            : `โควตาสัปดาห์นี้เหลือประมาณ ${this.freeMd().toFixed(1)} MD`,
        detail: `ระดับ ${this.view().level} · ${this.quotaHint()}`,
        route: '/schedule',
        routeLabel: 'เช็กปฏิทิน & วันลา',
      });
      this.coachQuery.set('');
      return;
    }

    // Search user's own tickets by ID or title
    const matchedOpen = this.dueAgenda().find(
      (item) => item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q),
    );
    if (matchedOpen) {
      this.coachReply.set({
        query: raw,
        headline: `พบใบงานเปิด ${matchedOpen.id}`,
        detail: `${matchedOpen.title} · สถานะ ${matchedOpen.status} · กำหนดส่ง ${matchedOpen.dueLabel}`,
        ticketId: matchedOpen.id,
      });
      this.coachQuery.set('');
      return;
    }

    const matchedClosed = this.view().closedWork.find(
      (item) => item.id.toLowerCase().includes(q) || item.title.toLowerCase().includes(q),
    );
    if (matchedClosed) {
      this.coachReply.set({
        query: raw,
        headline: `พบใบงานปิดแล้ว ${matchedClosed.id}`,
        detail: `${matchedClosed.title} · ได้คะแนน ${matchedClosed.score != null ? Math.round(matchedClosed.score) : '-'} · ใช้จริง ${matchedClosed.actualMd} MD`,
        ticketId: matchedClosed.id,
      });
      this.coachQuery.set('');
      return;
    }

    this.coachReply.set({
      query: raw,
      headline: `ไม่พบใบงานที่ตรงกับ "${raw}"`,
      detail: 'ลองพิมพ์รหัสใบงาน หรือกดคำสั่งด่วน เช่น "งานไหนเสี่ยงสุด", "สรุปคะแนนฉัน", "โควตาคงเหลือ"',
      route: '/work/board',
      routeLabel: 'ไปที่บอร์ดงาน',
    });
    this.coachQuery.set('');
  }
}

interface DeliveryCheckItem {
  id: string;
  label: string;
  done: boolean;
}

function nextDeliveryAction(status: string): string {
  switch (status) {
    case 'In Progress':
    case 'Reopened':
      return 'อัปเดตความคืบหน้า / แนบ MR';
    case 'Code Review':
      return 'เร่งรีวิวหรือตอบคอมเมนต์ MR';
    case 'Ready for QA':
      return 'รอเข้าคิว QA · ตรวจหลักฐานส่งมอบ';
    case 'In QA':
      return 'ติดตามผลทดสอบ / แก้บั๊กที่ตีกลับ';
    case 'Blocked':
      return 'ระบุบล็อกเกอร์และแจ้งทีมที่เกี่ยวข้อง';
    default:
      return 'อัปเดตสถานะบนบอร์ด';
  }
}

function deliveryChecklist(status: string, hasMr: boolean): DeliveryCheckItem[] {
  const inReviewOrLater = ['Code Review', 'Ready for QA', 'In QA', 'Done'].includes(status);
  const readyForQaOrLater = ['Ready for QA', 'In QA', 'Done'].includes(status);
  return [
    { id: 'progress', label: 'งานอยู่ในมือ / อัปเดตสถานะแล้ว', done: status !== 'To Do' && status !== 'Backlog' },
    { id: 'mr', label: 'มีลิงก์ MR', done: hasMr || inReviewOrLater },
    { id: 'review', label: 'ผ่าน / อยู่ขั้น Code Review ขึ้นไป', done: inReviewOrLater },
    { id: 'qa', label: 'พร้อมหรืออยู่ขั้น QA', done: readyForQaOrLater },
  ];
}

const STALE_SLICE_LABEL = `ค้างนานเกิน ${STALE_OVERDUE_DAYS} วัน`;

type OverviewSegment = 'closed' | 'progress' | 'review' | 'risk' | 'stale' | 'backlog';

/** Labels of the overview donut slices → the bucket that slice counts. */
const OVERVIEW_SEGMENT_BY_LABEL: Record<string, OverviewSegment> = {
  'ปิดสมบูรณ์': 'closed',
  'กำลังพัฒนา (ตามแผน)': 'progress',
  'กำลังพัฒนา': 'progress',
  'รอตรวจ / QA': 'review',
  'เสี่ยง / เลยกำหนด': 'risk',
  [STALE_SLICE_LABEL]: 'stale',
  'รอเริ่ม': 'backlog',
  'รอเริ่ม (Backlog)': 'backlog',
};

/**
 * Which overview donut slice an open agenda item falls in (risk first). Months-late tickets get
 * their own slice: they are neither on plan nor waiting to start.
 */
function overviewSegmentOf(
  item: { id: string; status: string },
  riskIds: ReadonlySet<string>,
  staleIds: ReadonlySet<string>,
): Exclude<OverviewSegment, 'closed'> {
  if (riskIds.has(item.id)) return 'risk';
  if (staleIds.has(item.id)) return 'stale';
  if (item.status === 'Code Review' || item.status === 'Ready for QA' || item.status === 'In QA') return 'review';
  if (item.status === 'In Progress' || item.status === 'Reopened') return 'progress';
  return 'backlog';
}
