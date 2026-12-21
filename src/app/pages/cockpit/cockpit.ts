import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { ApiClient } from '../../core/api-client';
import { ActivatedRoute } from '@angular/router';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { TicketBrowseBridge } from '../../core/ticket-browse-bridge';
import { TicketBrowseState } from '../../core/ticket-browse-state';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { currentViewer, effectiveRole, onTimeTargetPct, trackWeights } from '../../core/admin-settings';
import {
  FilterChipOption,
  FilterChipsComponent,
  HeroBandComponent,
  HeroBandMetric,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import { OverviewGlanceComponent } from './overview-glance/overview-glance';
import {
  SfChartComponent,
  SfChartOptions,
  SfChartSeriesConfig,
  scorePartWaterfallSeries,
} from '../../shared/sf/sf-chart/sf-chart';
import { SfDialogComponent } from '../../shared/sf/sf-dialog/sf-dialog';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../shared/sf/sf-donut-chart/sf-donut-chart';
import {
  mdCompositionTrend,
  MdCompositionPoint,
  personMonthIndexHeatmap,
  scoreWaterfall,
} from '../../core/dashboard-charts';
import { computeHandoffSlaSummary, computeQualityAuditSummary } from '../../core/multi-team';
import { normalizeTrack, Ticket, trackDisplayLabel } from '../../core/models';
import { INDEX_TARGET, scoreTicket } from '../../core/scoring';
import {
  CHART_DRILL_ROW_CAP,
  ChartDrillService,
  ChartPointArgs,
  chartPointIndex,
  chartPointX,
  chartSeriesIndex,
} from '../../core/chart-drill.service';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { ViewportService } from '../../core/viewport.service';
import { evaluatePolicySla } from '../../../../shared/domain/policy-sla';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import { todayInBangkok, workflowStatusOf } from '../../../../shared/domain/workflow';
import { countsAsWeekLoad, openLoad } from '../../core/capacity';
import { TicketTypeChartComponent } from '../../shared/ui/ticket-type-chart/ticket-type-chart';

export type BentoMaximizeType = 'workload' | 'trend' | 'combo' | 'quality' | 'stage' | 'bottlenecks' | null;

interface OlsTrendPoint {
  month: string;
  /** null = no index for that month (no one on screen closed a ticket, or the month is only partly loaded) */
  actual: number | null;
  ols: number;
  target: number;
}

interface QualityPiePoint {
  bucket: QualityBucket;
  label: string;
  count: number;
  pct: number;
  color: string;
}

/**
 * 0 = ผ่านรอบแรก (ไม่เคยเปิดแก้ซ้ำ — กฎเดียวกับ KPI และ /quality/audit) · 1 = เปิดแก้ซ้ำ 1 ครั้ง ·
 * 2 = เปิดแก้ซ้ำ 2 ครั้งขึ้นไป — ชุดไม่ทับกัน รวมเท่ากับใบปิดทั้งหมด
 */
type QualityBucket = 0 | 1 | 2;

function qualityBucket(ticket: Ticket): QualityBucket {
  const reopened = ticket.reopenCount ?? 0;
  if (reopened > 1) return 2;
  return reopened === 1 ? 1 : 0;
}

/** ลำดับเดียวกับ series แท่งซ้อนในกราฟภาระงาน (ในแผน / นอกแผน / สั่งตรง MD) — ตรงกับ mdCompositionTrend */
const WORKLOAD_KINDS = [
  { kind: 'planned', label: 'งานในแผน' },
  { kind: 'unplanned', label: 'งานนอกแผน' },
  { kind: 'mandate', label: 'งานด่วนผู้บริหาร (MD-Direct)' },
] as const;
type WorkloadKind = (typeof WORKLOAD_KINDS)[number]['kind'];

function workloadKind(ticket: Ticket): WorkloadKind {
  if (ticket.isMdDirect) return 'mandate';
  if (ticket.unplanned) return 'unplanned';
  return 'planned';
}

/** MD ที่กราฟภาระงานนับต่อใบ */
function workloadEffort(ticket: Ticket): number {
  return ticket.actualMd || ticket.estimateMd || 0;
}

/** ลำดับเดียวกับ series ของกราฟ Stage Aging */
const STAGE_SERIES = [
  { stage: 'dev', label: 'Dev ทำงาน' },
  { stage: 'review', label: 'รอ/ตรวจ MR' },
  { stage: 'qa', label: 'รอ/ตรวจ QA' },
] as const;
type StageKey = (typeof STAGE_SERIES)[number]['stage'];

/** จัดสถานะเข้าช่วงแบบเดียวกับ deriveStageAging */
function stageOfStatus(status: string): StageKey {
  if (status === 'Code Review') return 'review';
  if (status === 'Ready for QA' || status === 'In QA') return 'qa';
  return 'dev';
}

/** ลำดับเดียวกับจุดในกราฟ waterfall ของ scoreWaterfall */
const SCORE_PARTS = [
  { part: 'week', label: 'ส่งตรงสัปดาห์' },
  { part: 'accuracy', label: 'ความแม่น' },
  { part: 'review', label: 'รีวิว' },
  { part: 'reopen', label: 'ไม่ถูกเปิดซ้ำ' },
  { part: 'total', label: 'รวมคะแนนใบ' },
] as const;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

import { TicketAssigneeComponent } from '../../shared/ui/ticket-assignee/ticket-assignee';

@Component({
  selector: 'app-cockpit',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TicketAssigneeComponent,
    TicketTypeChartComponent,
    SfButtonComponent,
    SfTooltipComponent,
    HeroBandComponent,
    FilterChipsComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfDialogComponent,
    OverviewGlanceComponent,
  ],
  providers: [TicketBrowseState],
  templateUrl: './cockpit.html',
  styleUrl: './cockpit.scss',
})
export class CockpitPage {
  private readonly route = inject(ActivatedRoute);
  protected readonly scorecard = inject(ScorecardService);
  protected readonly theme = inject(ThemeService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly chartDrill = inject(ChartDrillService);
  /** เฉพาะฉัน / ของทีม / เลือกคน บนแถบตัวกรองหลัก */
  private readonly browse = inject(TicketBrowseState);
  private readonly api = inject(ApiClient, { optional: true });

  constructor() {
    if (this.route.snapshot.data['scope'] === 'mine' || effectiveRole() === 'member') {
      this.browse.setPeopleScope('mine');
    }
    if (effectiveRole() !== 'member') {
      inject(TicketBrowseBridge).attach(this.browse, inject(DestroyRef));
    }
    // Closed tickets come from the server: the bootstrap list stops at 2,500 rows, open work
    // first, so it holds only a fraction of the team's closed tickets.
    effect(() => {
      const ids = this.closedScopeIds();
      if (!this.scorecard.apiReady() || ids.length === 0) return;
      untracked(() => void this.loadClosedTickets(ids));
    });
  }

  /** Closed tickets in the 180-day score window for the people on screen (server list). */
  private readonly closedRemote = signal<{
    key: string;
    people: ReadonlySet<string>;
    tickets: readonly Ticket[];
    truncated: boolean;
    /** First day (YYYY-MM-DD) of the server's closed window. */
    windowStart: string;
  } | null>(null);
  protected readonly closedRemoteState = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  private closedSeq = 0;

  private readonly closedScopeIds = computed(() => [...new Set(this.glancePeople().map((p) => p.id))].sort());

  private async loadClosedTickets(ids: readonly string[]): Promise<void> {
    const key = ids.join(',');
    if (this.closedRemote()?.key === key && this.closedRemoteState() === 'ready') return;
    if (!this.api) {
      this.closedRemoteState.set('error');
      return;
    }
    const seq = ++this.closedSeq;
    this.closedRemoteState.set('loading');
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (seq !== this.closedSeq) return;
    try {
      // A long list of ids makes a long URL; past that, ask for everyone visible and filter here.
      const res = await this.api.getCockpitClosedTickets(ids.length <= 120 ? ids : []);
      if (seq !== this.closedSeq) return;
      const days = res.closedWithinDays ?? 180;
      const windowStart = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
      this.closedRemote.set({
        key,
        people: new Set(ids),
        tickets: res.tickets ?? [],
        truncated: !!res.truncated,
        windowStart,
      });
      this.closedRemoteState.set('ready');
    } catch (err) {
      if (seq !== this.closedSeq) return;
      console.warn('cockpit closed tickets unavailable', err);
      this.closedRemoteState.set('error');
    }
  }

  /**
   * The app's tickets plus the server's closed list for the people it covers. The app's copy wins
   * (it is live: closed, reopened or edited during the visit); the server list fills in the closed
   * tickets the app never loaded. The app's own closed tickets older than the window are dropped
   * (the signed-in user's reach back 365 days) so every person is counted over the same window.
   */
  private readonly sourceTickets = computed<readonly Ticket[]>(() => {
    const all = this.scorecard.tickets();
    const remote = this.closedRemote();
    if (!remote) return all;
    const kept = all.filter(
      (t) =>
        !(
          t.closed &&
          remote.people.has(t.assigneeId) &&
          t.closedOn &&
          t.closedOn.slice(0, 10) < remote.windowStart
        ),
    );
    const localIds = new Set(all.map((t) => t.id));
    return [...kept, ...remote.tickets.filter((t) => !localIds.has(t.id))];
  });

  /** True when viewing as Member (or legacy /me/cockpit); false for Lead/Admin team & org cockpit */
  protected readonly isMine = computed(
    () =>
      this.route.snapshot.data['scope'] === 'mine' ||
      effectiveRole() === 'member' ||
      this.browse.peopleScope() === 'mine',
  );

  /** คนที่เลือกจาก「เลือกคน」บนแถบหลัก — null = ไม่กรองเพิ่ม (ใช้เมื่อไม่ใช่โหมดของฉัน) */
  private readonly pickedPeople = computed<ReadonlySet<string> | null>(() =>
    this.isMine() ? null : this.browse.narrowPersonIds(''),
  );
  private onlyPicked<T>(rows: readonly T[], idOf: (row: T) => string): readonly T[] {
    const picked = this.pickedPeople();
    return picked ? rows.filter((row) => picked.has(idOf(row))) : rows;
  }
  protected readonly role = effectiveRole;

  // Viewport & Presentation States
  protected readonly maximizedCard = signal<BentoMaximizeType>(null);

  // Advanced Visual Controls
  private readonly viewport = inject(ViewportService);
  /** A phone starts at 6 months: 12 stacked months do not fit 375px. */
  protected readonly periodFilter = signal<'ALL' | '6M' | '3M' | '2M'>(this.viewport.isMobile() ? '6M' : 'ALL');
  protected readonly periodChipOptions: FilterChipOption[] = [
    { id: 'ALL', label: 'ทั้งหมด' },
    { id: '6M', label: '6 เดือน' },
    { id: '3M', label: '3 เดือน' },
    { id: '2M', label: '2 เดือน' },
  ];
  protected readonly viewMode = signal<'combo' | 'split'>('combo');
  /** เป้าส่งมอบตรงเวลา (%) จากตั้งค่าระบบ (/admin?tab=scoring) — ใช้ทั้งเส้นเป้าบนกราฟ ป้าย และคำใบ้ KPI */
  protected readonly onTimeTarget = onTimeTargetPct;

  protected setPeriodFilter(id: string): void {
    if (id === 'ALL' || id === '6M' || id === '3M' || id === '2M') {
      this.periodFilter.set(id);
    }
  }

  protected readonly activePerson = computed(() => {
    const session = currentSession();
    return session?.person ?? currentViewer();
  });

  /** Scoped tickets */
  protected readonly scopedTickets = computed<readonly Ticket[]>(() => {
    const filtered = this.workspace.applyToTickets(this.sourceTickets(), this.scorecard.people());
    if (!this.isMine()) {
      return this.onlyPicked(filtered, (t) => t.assigneeId);
    }
    const myId = this.activePerson().id;
    return filtered.filter((t) => t.assigneeId === myId);
  });

  protected readonly filterHint = computed(() =>
    this.workspace.hasActiveFilter() ? `กำลังกรอง: ${this.workspace.filterSummary()}` : '',
  );

  /**
   * การ์ดสรุปต้องเห็นงานที่ปิดแล้วด้วย — ตัวกรองสถานะเริ่มต้นของทั้งแอปคือเฉพาะที่ยังไม่ปิด
   * จึงคงทีม/คน/สาย/ช่วงเวลา แต่ไม่ตัดสถานะปิดออกจากการ์ดนี้
   */
  protected readonly glanceTickets = computed<readonly Ticket[]>(() => {
    const scope = { ...this.workspace.scope(), statusScope: 'all' as const };
    const filtered = filterTicketsByWorkspace(
      this.sourceTickets(),
      this.scorecard.people(),
      scope,
      this.workspace.activeCycle(),
    );
    if (!this.isMine()) {
      return this.onlyPicked(filtered, (t) => t.assigneeId);
    }
    const myId = this.activePerson().id;
    return filtered.filter((ticket) => ticket.assigneeId === myId);
  });

  protected readonly glancePeople = computed(() => {
    const people = this.workspace.applyToPeople(this.scorecard.people());
    if (!this.isMine()) {
      return this.onlyPicked(people, (p) => p.id);
    }
    const myId = this.activePerson().id;
    return people.filter((person) => person.id === myId);
  });

  protected readonly glanceScopeLabel = computed(() => {
    if (this.isMine()) {
      return 'งานของฉัน';
    }
    const picked = this.pickedPeople();
    if (picked) {
      return `${picked.size} คนที่เลือก`;
    }
    const team = this.workspace.teamOptions().find((row) => row.value === this.workspace.teamId());
    if (team?.value) return team.text;
    const n = this.glancePeople().length.toLocaleString('th-TH');
    return this.workspace.hasActiveFilter() ? `${n} คนตามตัวกรอง` : `ทุกคนในสิทธิ์ ${n} คน`;
  });

  protected readonly canOpenHandoff = computed(() => this.role() !== 'member');

  // ==========================================
  // Hero KPI Calculations
  // ==========================================
  /** ใบที่ยังเปิดในขอบเขต (heroKpis) */
  private readonly heroActiveTickets = computed(() => this.scopedTickets().filter((t) => !t.closed));

  /** ใบที่ปิดแล้วในขอบเขต (heroKpis) */
  private readonly heroClosedTickets = computed(() => this.glanceTickets().filter((t) => t.closed));

  protected readonly heroKpis = computed(() => {
    const active = this.heroActiveTickets();
    const allScoped = this.glanceTickets();
    const closed = this.heroClosedTickets();

    // 1. Score / Index
    let mainScore = 0;
    if (this.isMine()) {
      const myRow = this.scorecard.personRows().find((p) => p.id === this.activePerson().id);
      mainScore = myRow && myRow.index > 0 ? Math.round(myRow.index * 10) / 10 : 0;
    } else {
      const teamPeople = new Set(this.glancePeople().map((p) => p.id));
      const scoredRows = this.scorecard
        .personRows()
        .filter((p) => p.index > 0 && teamPeople.has(p.id));
      mainScore =
        scoredRows.length > 0
          ? Math.round((scoredRows.reduce((sum, p) => sum + p.index, 0) / scoredRows.length) * 10) / 10
          : 0;
    }

    // 2. Load in hand: the same rule as /me, the sidebar and the queue (countsAsWeekLoad + openLoad):
    // not tickets handed to QA (unless the owner is QA), on hold or months overdue; no estimate → size or 1 MD.
    const today = todayInBangkok();
    const trackOf = new Map(this.scorecard.people().map((p) => [p.id, normalizeTrack(p.track)]));
    const inHand = active.filter((t) => countsAsWeekLoad(t, today, { qaTrack: trackOf.get(t.assigneeId) === 'QA' }));
    const load = openLoad(inHand);
    const activeWipMd = Math.round(load.md * 10) / 10;
    const openMissingEstimateCount = load.guessed;
    const closedTotalMd = Math.round(closed.reduce((sum, t) => sum + (t.actualMd || 0), 0) * 10) / 10;

    // 3. On-Time Reliability (สอดคล้องกับ Overview Glance ด้านบน)
    const onTimeCount = closed.filter((t) => (t.weekOffset ?? 0) <= 0).length;
    const onTimeRate = closed.length > 0 ? Math.round((onTimeCount / closed.length) * 100) : 0;

    // 4. Quality & AI Health (สอดคล้องกับ Overview Glance ด้านบน)
    const qualityReport = computeQualityAuditSummary(allScoped, this.scorecard.people());
    const ftRate = closed.length > 0 ? (qualityReport.kpis.firstTimeRightPct ?? 0) : 0;

    return {
      mainScore,
      activeWipMd,
      activeCount: active.length,
      inHandCount: inHand.length,
      openMissingEstimateCount,
      closedTotalMd,
      closedCount: closed.length,
      onTimeRate,
      firstTimeRightRate: ftRate,
      defectEscapeCount: qualityReport.kpis.bugEscapeCount,
    };
  });

  /** Until the tickets, the server scores and the closed list are in, the KPIs show «…» rather than partial values. */
  protected readonly dataLoading = computed(
    () =>
      this.scorecard.bootstrapState() === 'loading' ||
      !this.scorecard.apiReady() ||
      this.scorecard.ticketsLoading() ||
      // Server scores are asked for once the bootstrap succeeds; offline there are none to wait for.
      (this.api !== null && this.scorecard.bootstrapState() === 'ready' && !this.scorecard.ledgerSettled()) ||
      (this.api !== null &&
        this.closedScopeIds().length > 0 &&
        (this.closedRemoteState() === 'idle' || this.closedRemoteState() === 'loading')),
  );

  /** ใบปิดที่มีอยู่แต่ยังไม่มี Estimate และ Actual — กราฟ MD จะราบเพราะไม่มีชั่วโมง */
  protected readonly closedMissingEffort = computed(() => {
    const closed = this.glanceTickets().filter((t) => t.closed);
    const missing = closed.filter((t) => !(t.actualMd > 0) && !(t.estimateMd > 0)).length;
    return { closed: closed.length, missing };
  });

  protected readonly closedMdHint = computed(() => {
    const kpis = this.heroKpis();
    const gap = this.closedMissingEffort();
    if (gap.closed > 0 && kpis.closedTotalMd === 0) {
      return `${gap.closed} ใบปิด · ยังไม่มี Estimate/Actual MD ${gap.missing} ใบ`;
    }
    return `${kpis.closedCount} ใบงานที่ส่งมอบ`;
  });

  protected readonly periodScopeHint = computed(() => {
    switch (this.periodFilter()) {
      case '2M':
        return 'ช่วง 2 เดือนล่าสุดบนกราฟ';
      case '3M':
        return 'ช่วง 3 เดือนล่าสุดบนกราฟ';
      case '6M':
        return 'ช่วง 6 เดือนล่าสุดบนกราฟ';
      default:
        return this.closedWindowHint();
    }
  });

  /** Which closed tickets the numbers cover. */
  protected readonly closedWindowHint = computed(() => {
    const remote = this.closedRemote();
    const state = this.closedRemoteState();
    if (this.api && this.closedScopeIds().length > 0 && (state === 'idle' || state === 'loading')) {
      return 'กำลังโหลดใบปิด…';
    }
    if (state === 'error' || !remote) {
      return 'ใบปิดเฉพาะที่โหลดได้ ตัวเลขอาจไม่ครบ';
    }
    return remote.truncated ? 'ใบปิดใน 180 วันล่าสุด (10,000 ใบแรก)' : 'ใบปิดใน 180 วันล่าสุด';
  });

  protected readonly workloadChartSubtitle = computed(() => {
    const gap = this.closedMissingEffort();
    const base =
      'แกนซ้าย: ภาระงานสะสมเป็นแท่งซ้อน · แกนขวา: อัตราส่งตรงเวลาและดัชนีคะแนน · ' +
      this.periodScopeHint();
    if (gap.closed > 0 && gap.missing === gap.closed) {
      return `${base} · ใบปิด ${gap.closed} ใบยังไม่มี Estimate/Actual จึงไม่ขึ้นแท่ง MD`;
    }
    if (gap.missing > 0) {
      return `${base} · ใบปิด ${gap.closed} ใบ · ขาด Estimate/Actual ${gap.missing} ใบ`;
    }
    return base;
  });

  protected readonly bandMetrics = computed((): HeroBandMetric[] => {
    if (this.dataLoading()) {
      return [
        { label: this.isMine() ? 'ดัชนีผลงานของฉัน' : 'ดัชนีคะแนนเฉลี่ยทีม', value: '…', hint: 'กำลังโหลดข้อมูล' },
        { label: 'ภาระงานในมือ', value: '…', unit: 'MD', hint: 'กำลังโหลดข้อมูล' },
        { label: 'ส่งมอบตรงเวลา', value: '…', unit: '%', hint: this.periodScopeHint() },
        { label: 'คุณภาพส่งมอบ', value: '…', unit: '%', hint: 'กำลังโหลดข้อมูล' },
      ];
    }
    const kpis = this.heroKpis();
    const target = INDEX_TARGET;
    const onScore = kpis.mainScore >= target;
    const missingEstHint =
      kpis.openMissingEstimateCount > 0
        ? ` · ${kpis.openMissingEstimateCount.toLocaleString('th-TH')} ใบไม่มี Est คิดตามขนาด`
        : '';
    return [
      {
        label: this.isMine() ? 'ดัชนีผลงานของฉัน' : 'ดัชนีคะแนนเฉลี่ยทีม',
        value: kpis.mainScore,
        hint: onScore
          ? `ผ่านเป้า +${(kpis.mainScore - target).toFixed(1)} · เป้า ${target}`
          : `ต่ำกว่าเป้า ${(target - kpis.mainScore).toFixed(1)} · เป้า ${target}`,
        tone: onScore ? 'good' : 'bad',
      },
      {
        label: 'ภาระงานในมือ',
        value: kpis.activeWipMd.toLocaleString('th-TH', { maximumFractionDigits: 1 }),
        unit: 'MD',
        hint:
          `${kpis.inHandCount.toLocaleString('th-TH')} ใบในมือ จาก ${kpis.activeCount.toLocaleString('th-TH')} ใบเปิด` +
          ` (ไม่นับที่ส่ง QA · พักไว้ · ค้างเกิน 90 วัน)${missingEstHint}`,
      },
      {
        label: 'ส่งมอบตรงเวลา',
        value: kpis.onTimeRate,
        unit: '%',
        hint: `เป้า ${this.onTimeTarget()}% · ${this.periodScopeHint()}`,
      },
      {
        label: 'คุณภาพส่งมอบ',
        value: kpis.firstTimeRightRate,
        unit: '%',
        hint: `ผ่านรอบแรก (ไม่เคยเปิดแก้ซ้ำ) · บั๊กหลุดขึ้นระบบจริง ${kpis.defectEscapeCount} ใบ`,
      },
    ];
  });

  // ==========================================
  // Chart 1: Workload Composition (Planned vs Unplanned vs MD Mandate)
  // ==========================================
  protected readonly workloadData = computed<MdCompositionPoint[]>(() => {
    const points = mdCompositionTrend(this.glanceTickets());
    // Months up to the one the server's closed window starts in are only partly loaded: say so on
    // the axis rather than let a short bar read as a slow month.
    const partialMonth = this.closedRemote()?.windowStart.slice(0, 7) ?? '';
    if (!partialMonth) return points;
    const keys = this.closedMonthKeys();
    return points.map((p, i) => (keys[i] && keys[i] <= partialMonth ? { ...p, month: `${p.month} (บางส่วน)` } : p));
  });

  /** เดือน (YYYY-MM) ที่มีใบปิด เรียงแบบเดียวกับ mdCompositionTrend — index ตรงกับ workloadData() */
  private readonly closedMonthKeys = computed<string[]>(() => {
    const keys = new Set<string>();
    for (const t of this.glanceTickets()) {
      if (t.closed && t.closedOn) keys.add(t.closedOn.slice(0, 7));
    }
    return [...keys].sort();
  });

  /**
   * The development index per month: each person's index over the tickets they closed that month
   * (same formula as the team page and the person profile), averaged over the people who closed any.
   */
  private readonly monthlyTeamIndex = computed<ReadonlyMap<string, number>>(() => {
    const heat = personMonthIndexHeatmap(this.glancePeople(), this.glanceTickets(), trackWeights(), {
      leaves: this.scorecard.leaves(),
    });
    const sums = new Map<string, { total: number; count: number }>();
    for (const cell of heat.cells) {
      const cur = sums.get(cell.monthKey) ?? { total: 0, count: 0 };
      cur.total += cell.index;
      cur.count += 1;
      sums.set(cell.monthKey, cur);
    }
    return new Map([...sums].map(([key, v]) => [key, Math.round((v.total / v.count) * 10) / 10]));
  });

  // ==========================================
  // Chart 2: Delivery Trendline & OLS Regression (computed from real closed tickets)
  // ==========================================
  protected readonly olsTrend = computed<{ points: OlsTrendPoint[]; slopeText: string; isPositive: boolean }>(() => {
    const raw = this.workloadData();
    const n = raw.length;
    if (n === 0) {
      return { points: [], slopeText: '+0.0/เดือน', isPositive: true };
    }

    const keys = this.closedMonthKeys();
    const indexByMonth = this.monthlyTeamIndex();
    // The month the server window starts in is only partly loaded, so its index would be scored
    // against a full month's quota; leave it out, like months nobody on screen closed anything in.
    const partialMonth = this.closedRemote()?.windowStart.slice(0, 7) ?? '';
    const points: OlsTrendPoint[] = raw.map((d, i) => {
      const key = keys[i] ?? '';
      const score = key && key > partialMonth ? (indexByMonth.get(key) ?? null) : null;
      return {
        month: d.month,
        actual: score,
        ols: score ?? 0,
        target: INDEX_TARGET,
      };
    });

    // Ordinary Least Squares over the months that have an index
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    let m = 0;
    for (let i = 0; i < n; i++) {
      const y = points[i].actual;
      if (y === null) continue;
      m++;
      sumX += i;
      sumY += y;
      sumXY += i * y;
      sumXX += i * i;
    }
    if (m === 0) {
      return { points, slopeText: '+0.0/เดือน', isPositive: true };
    }
    const meanX = sumX / m;
    const meanY = sumY / m;
    const den = sumXX - sumX * meanX;
    const slope = den === 0 ? 0 : (sumXY - sumX * meanY) / den;
    const intercept = meanY - slope * meanX;

    for (let i = 0; i < n; i++) {
      points[i].ols = Math.round((intercept + slope * i) * 10) / 10;
    }

    const roundedSlope = Math.round(slope * 10) / 10;
    const sign = roundedSlope >= 0 ? '+' : '';
    const slopeText = `${sign}${roundedSlope}/เดือน (${roundedSlope >= 0 ? 'พัฒนาขึ้น' : 'เฝ้าระวัง'})`;

    return {
      points,
      slopeText,
      isPositive: roundedSlope >= 0,
    };
  });

  // ==========================================
  // Chart: Unified Dual-Axis Combo Overview
  // ==========================================
  /** Index of the first month kept by the period chips (same cut for combo and split views). */
  private readonly periodStart = computed(() => {
    const len = this.workloadData().length;
    const filter = this.periodFilter();
    const keep = filter === '2M' ? 2 : filter === '3M' ? 3 : filter === '6M' ? 6 : len;
    return len - Math.min(len, keep);
  });
  protected readonly periodWorkloadData = computed(() => this.workloadData().slice(this.periodStart()));
  protected readonly periodTrendPoints = computed(() => this.olsTrend().points.slice(this.periodStart()));

  protected readonly comboOverviewData = computed(() => {
    const workload = this.workloadData();
    const ols = this.olsTrend().points;
    const sliceLen = workload.length - this.periodStart();

    const rawSlice = workload.slice(workload.length - sliceLen);
    const olsSlice = ols.slice(ols.length - sliceLen);
    const keySlice = this.closedMonthKeys().slice(workload.length - sliceLen);

    const closed = this.glanceTickets().filter((t) => t.closed);
    const monthOnTime = new Map<string, { onTime: number; total: number }>();
    for (const t of closed) {
      const m = String(t.closedOn ?? '').slice(0, 7);
      if (!m) continue;
      const cur = monthOnTime.get(m) ?? { onTime: 0, total: 0 };
      cur.total++;
      if ((t.weekOffset ?? 0) <= 0) cur.onTime++;
      monthOnTime.set(m, cur);
    }

    return rawSlice.map((w, idx) => {
      const o = olsSlice[idx];
      const monthKey = keySlice[idx] ?? '';
      const stats = monthOnTime.get(monthKey);
      const onTimeRate =
        stats && stats.total > 0 ? Math.round((stats.onTime / stats.total) * 100) : 0;
      return {
        month: w.month,
        monthKey,
        plannedMd: w.plannedMd,
        unplannedGeneralMd: w.unplannedGeneralMd,
        mdMandateMd: w.mdMandateMd,
        totalMd: w.totalMd,
        onTimeRate,
        avgIndex: o?.actual ?? null,
        olsIndex: o?.ols ?? 0,
      };
    });
  });

  // ==========================================
  // Chart 3: Quality Gate Pie (Mutually exclusive buckets summing to 100%)
  // ==========================================
  protected readonly qualityPieData = computed<QualityPiePoint[]>(() => {
    const tickets = this.glanceTickets();
    const closed = tickets.filter((t) => t.closed);
    if (closed.length === 0) {
      return [];
    }

    const counts = [0, 0, 0];
    for (const t of closed) counts[qualityBucket(t)]++;
    const [firstTime, rework, escape] = counts;
    const total = closed.length;

    return [
      { bucket: 0, label: 'ผ่านรอบแรก (FTR)', count: firstTime, pct: Math.round((firstTime / total) * 100), color: '#10b981' },
      { bucket: 1, label: 'เปิดแก้ซ้ำ 1 ครั้ง', count: rework, pct: Math.round((rework / total) * 100), color: '#f59e0b' },
      { bucket: 2, label: 'เปิดแก้ซ้ำ 2 ครั้งขึ้นไป', count: escape, pct: Math.round((escape / total) * 100), color: '#ef4444' },
    ];
  });

  // ==========================================
  // Chart 4: Stage Aging / Handoff SLA
  // ==========================================
  protected readonly stageAgingData = computed(() => {
    const tickets = this.scopedTickets();
    const stageLogs = this.scorecard.stageLogs();
    const people = this.scorecard.people();
    return computeHandoffSlaSummary(tickets, stageLogs, people).stageAging;
  });

  /**
   * Hours per ticket in each stage (total ÷ tickets that spent time there): a sum grows with the
   * team's size and a few tickets left for months, so it says little about where work waits.
   */
  protected readonly stageAverageData = computed(() =>
    this.stageAgingData().map((row) => {
      const avg = (hours: number, stage: StageKey) => {
        const n = this.stageContributors(row.track, stage, true).length;
        return n > 0 ? round1(hours / n) : 0;
      };
      return {
        track: row.track,
        inProgressHours: avg(row.inProgressHours, 'dev'),
        reviewHours: avg(row.reviewHours, 'review'),
        qaHours: avg(row.qaHours, 'qa'),
      };
    }),
  );

  // ==========================================
  // Insights / Risk Radar Bottlenecks
  // ==========================================
  /** Open tickets in each risk group; the side card shows a few of them, the maximize dialog the counts. */
  private readonly riskGroups = computed(() => {
    const active = this.scopedTickets().filter((t) => !t.closed);
    const today = todayInBangkok();
    return {
      blockers: active.filter((t) => t.blocker || t.isPaused),
      slaBreaches: active.filter((t) => evaluatePolicySla(t, today).state === 'breached'),
      slaAlerts: active.filter((t) => evaluatePolicySla(t, today).state === 'alert-due'),
      overruns: active.filter((t) => (t.workingDaysLeft ?? 1) < 0 || (t.actualMd > t.estimateMd && t.estimateMd > 0)),
    };
  });

  protected readonly riskCounts = computed(() => {
    const g = this.riskGroups();
    return [
      { label: 'ติดบล็อก/พักเวลา', count: g.blockers.length, tone: 'danger' as const },
      { label: 'เลย Policy SLA', count: g.slaBreaches.length, tone: 'danger' as const },
      { label: 'เตือน Alert SLA', count: g.slaAlerts.length, tone: 'warning' as const },
      { label: 'เกินแผน / เกินกำหนดส่ง', count: g.overruns.length, tone: 'warning' as const },
    ];
  });

  protected readonly bottleneckItems = computed(() => {
    const { blockers, slaBreaches, slaAlerts, overruns } = this.riskGroups();

    const list = [];
    for (const b of blockers.slice(0, 2)) {
      list.push({
        id: b.id,
        tag: 'ติดบล็อก/พักเวลา',
        tone: 'danger' as const,
        desc: `${b.id} ${b.module}: ${b.note || 'รอปลดล็อกระบบภายนอก'}`,
      });
    }
    for (const s of slaBreaches.slice(0, 2)) {
      list.push({
        id: s.id,
        tag: 'เลย Policy SLA',
        tone: 'danger' as const,
        desc: `${s.id} ${s.module}: เกิน Policy Date (${s.policyDate})`,
      });
    }
    for (const a of slaAlerts.slice(0, 1)) {
      list.push({
        id: a.id,
        tag: 'เตือน Alert SLA',
        tone: 'warning' as const,
        desc: `${a.id} ${a.module}: ถึงวันเตือนก่อนครบ Policy (${a.policyDate ?? a.alertDate})`,
      });
    }
    for (const o of overruns.slice(0, 2)) {
      if (list.some((item) => item.id === o.id)) continue;
      const isMdOverrun = o.estimateMd > 0 && o.actualMd > o.estimateMd;
      list.push({
        id: o.id,
        tag: isMdOverrun ? 'เวลาใช้จริงเกินแผน' : 'เกินกำหนดส่ง',
        tone: 'warning' as const,
        desc: isMdOverrun
          ? `${o.id} ${o.module}: ใช้ ${o.actualMd} MD (ประมาณ ${o.estimateMd} MD)`
          : `${o.id} ${o.module}: เกินกำหนดส่งแล้ว ${Math.abs(o.workingDaysLeft ?? 0)} วันทำการ`,
      });
    }
    if (list.length === 0) {
      list.push({
        id: 'HEALTHY',
        tag: 'ปกติสมบูรณ์',
        tone: 'success' as const,
        desc: 'ไม่มีใบงานติดบล็อกวิกฤต หรือค้างเกินเกณฑ์ SLA',
      });
    }
    return list.slice(0, 5);
  });

  protected openBottleneck(id: string, event: Event): void {
    event.stopPropagation();
    if (!id || id === 'HEALTHY') return;
    if (this.maximizedCard()) this.closeMaximize();
    this.ticketDetail.open(id);
  }

  protected openHandoffFromMaximize(): void {
    this.closeMaximize();
    void this.workspace.navigateWithFilter(['/work/handoff']);
  }

  protected readonly paceHealth = computed(() => {
    const kpis = this.heroKpis();
    const blocked = this.bottleneckItems().filter((item) => item.tone === 'danger').length;
    if (blocked > 0 || kpis.onTimeRate < 80 || kpis.firstTimeRightRate < 75) {
      return {
        label: 'ต้องดูแล',
        tone: 'warning' as const,
        hint: blocked > 0
          ? `พบงานติดวิกฤต ${blocked} รายการ · ตรวจเรดาร์ด้านล่าง`
          : `ตรงเวลา ${kpis.onTimeRate}% · คุณภาพ ${kpis.firstTimeRightRate}% ต่ำกว่าเป้า`,
      };
    }
    if (kpis.onTimeRate >= this.onTimeTarget() && kpis.firstTimeRightRate >= 85 && kpis.mainScore >= INDEX_TARGET) {
      return {
        label: 'ปกติ',
        tone: 'good' as const,
        hint: `ดัชนี ${kpis.mainScore} · งานค้าง ${kpis.activeWipMd} MD · ปิดแล้ว ${kpis.closedCount} ใบ`,
      };
    }
    return {
      label: 'คงที่',
      tone: 'info' as const,
      hint: `ส่งมอบ ${kpis.onTimeRate}% · ผ่านรอบแรก ${kpis.firstTimeRightRate}% · เป้าตรงเวลา ${this.onTimeTarget()}%`,
    };
  });

  // ==========================================
  // Chart Visual Layout Configurations
  // ==========================================
  protected readonly categoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelIntersectAction: 'Rotate45' as const,
    labelStyle: { color: 'var(--muted)', fontStyle: 'bold' },
  };
  protected readonly mdAxis = {
    title: 'วันทำงาน (MD)',
    majorGridLines: { width: 1, color: 'rgba(148, 163, 184, 0.12)' },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
  };
  protected readonly indexAxis = {
    title: 'ดัชนีคะแนน (Index)',
    minimum: 50,
    maximum: 100,
    majorGridLines: { width: 1, color: 'rgba(148, 163, 184, 0.12)' },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
    stripLines: [
      {
        start: INDEX_TARGET,
        size: 1.5,
        sizeType: 'Pixel' as const,
        color: 'rgba(59, 130, 246, 0.5)',
        dashArray: '3,3',
        text: `เป้า ${INDEX_TARGET} จุด`,
        horizontalAlignment: 'End' as const,
        textStyle: { color: '#3b82f6', size: '10px' },
      },
    ],
  };
  private readonly rateAxis = computed(() => ({
    name: 'rateAxis',
    opposedPosition: true,
    title: 'อัตราความสำเร็จ (%) / คะแนน',
    minimum: 0,
    maximum: 100,
    interval: 20,
    majorGridLines: { width: 0 },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
    stripLines: [
      {
        start: this.onTimeTarget(),
        size: 2,
        sizeType: 'Pixel' as const,
        color: 'rgba(34, 197, 94, 0.6)',
        dashArray: '4,4',
        text: `เป้าตรงเวลา ${this.onTimeTarget()}%`,
        horizontalAlignment: 'Start' as const,
        textStyle: { color: '#22c55e', size: '10px', fontWeight: 'bold' },
      },
    ],
  }));
  protected readonly horizontalCategoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
  };
  protected readonly hoursAxis = {
    title: 'ชั่วโมงเฉลี่ยต่อใบ',
    majorGridLines: { width: 1, color: 'rgba(148, 163, 184, 0.12)' },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
  };

  protected readonly scoreParts = computed(() => scoreWaterfall(this.scopedTickets()));
  protected readonly waterfallSeries = computed<SfChartSeriesConfig[]>(() =>
    scorePartWaterfallSeries(this.scoreParts().points),
  );
  protected readonly waterfallYAxis = {
    minimum: 0,
    maximum: 100,
    interval: 20,
    title: 'คะแนน',
    labelStyle: { color: 'var(--muted)' },
    majorGridLines: { width: 1, color: 'rgba(148, 163, 184, 0.12)' },
    lineStyle: { width: 0 },
  };
  protected readonly waterfallOptions: SfChartOptions = {
    height: '320px',
    margin: { top: 28, right: 24, bottom: 8, left: 4 },
    legend: { visible: false },
    tooltip: { enable: true, shared: false },
    enableAnimation: true,
  };

  protected readonly comboSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.comboOverviewData();
    return [
      { type: 'StackingColumn', dataSource: data, xName: 'month', yName: 'plannedMd', name: 'งานตามแผน', fill: '#2746b3' },
      { type: 'StackingColumn', dataSource: data, xName: 'month', yName: 'unplannedGeneralMd', name: 'งานนอกแผน', fill: '#0d9488' },
      { type: 'StackingColumn', dataSource: data, xName: 'month', yName: 'mdMandateMd', name: '⚡ งานด่วนผู้บริหาร (MD-Direct)', fill: '#f59e0b' },
      { type: 'Line', yAxisName: 'rateAxis', dataSource: data, xName: 'month', yName: 'onTimeRate', name: 'ส่งมอบตรงเวลา (%)', width: 2.5, fill: '#10b981', marker: { visible: true, width: 6, height: 6, fill: '#10b981' } },
      { type: 'Line', yAxisName: 'rateAxis', dataSource: data, xName: 'month', yName: 'avgIndex', name: 'ดัชนีคะแนนจริง', width: 2, dashArray: '4,4', fill: '#7c3aed', marker: { visible: true, width: 5, height: 5, fill: '#7c3aed' } },
    ];
  });
  protected readonly comboChartOptions = computed<SfChartOptions>(() => ({
    // On a phone the five legend items wrap to three rows: give them room instead of legend pages.
    height: this.viewport.isMobile() ? '360px' : '290px',
    margin: { top: 24, right: 20, bottom: 8, left: 8 },
    axes: [this.rateAxis()],
    legend: this.viewport.isMobile()
      ? { visible: true, position: 'Bottom', height: '72', textStyle: { color: 'var(--muted)', size: '10px' } }
      : { visible: true, position: 'Bottom', textStyle: { color: 'var(--muted)' } },
    tooltip: { enable: true },
    enableAnimation: true,
    exportable: true,
    exportFileName: 'cockpit-overview-combo',
  }));
  protected readonly comboMaxOptions = computed<SfChartOptions>(() => ({
    ...this.comboChartOptions(),
    height: '380px',
    legend: { visible: true, position: 'Top' },
  }));

  protected readonly workloadSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.periodWorkloadData();
    return [
      { type: 'StackingArea', dataSource: data, xName: 'month', yName: 'plannedMd', name: 'งานตามแผน', fill: '#2746b3', opacity: 0.85 },
      { type: 'StackingArea', dataSource: data, xName: 'month', yName: 'unplannedGeneralMd', name: 'งานนอกแผน', fill: '#0d9488', opacity: 0.85 },
      { type: 'StackingArea', dataSource: data, xName: 'month', yName: 'mdMandateMd', name: '⚡ งานด่วนผู้บริหาร (MD-Direct)', fill: '#f59e0b', opacity: 0.95 },
    ];
  });
  protected readonly workloadChartOptions: SfChartOptions = {
    height: '270px',
    margin: { top: 24, right: 20, bottom: 8, left: 8 },
    legend: { visible: true, position: 'Bottom', textStyle: { color: 'var(--muted)' } },
    tooltip: { enable: true },
    enableAnimation: true,
    exportable: true,
    exportFileName: 'cockpit-workload',
  };
  protected readonly workloadMaxOptions: SfChartOptions = { ...this.workloadChartOptions, height: '380px', legend: { visible: true, position: 'Top' } };

  protected readonly trendSeries = computed<SfChartSeriesConfig[]>(() => {
    const pts = this.periodTrendPoints();
    return [
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'actual', name: 'ดัชนีคะแนนจริง', width: 2.5, fill: '#3b82f6', marker: { visible: true, width: 6, height: 6, fill: '#3b82f6' } },
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'ols', name: 'เส้นแนวโน้ม', width: 2.2, dashArray: '4,4', fill: '#a855f7' },
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'target', name: `เป้า ${INDEX_TARGET} จุด`, width: 1.5, dashArray: '2,2', fill: '#ef4444' },
    ];
  });
  protected readonly trendChartOptions: SfChartOptions = {
    height: '270px',
    margin: { top: 24, right: 20, bottom: 8, left: 8 },
    legend: { visible: true, position: 'Bottom', textStyle: { color: 'var(--muted)' } },
    tooltip: { enable: true },
    enableAnimation: true,
    exportable: true,
    zoomable: true,
    crosshair: true,
    exportFileName: 'cockpit-ols-trend',
  };
  protected readonly trendMaxOptions: SfChartOptions = { ...this.trendChartOptions, height: '380px', legend: { visible: true, position: 'Top' } };

  protected readonly qualityDonutOptions = computed<SfDonutChartOptions>(() => ({
    height: '160px',
    innerRadius: '68%',
    radius: '90%',
    centerLabel: `${this.heroKpis().firstTimeRightRate}%`,
    centerSubLabel: 'ผ่าน<br>รอบแรก',
    palettes: ['#10b981', '#f59e0b', '#f43f5e'],
    legend: { visible: false },
    enableSmartLabels: false,
    tooltip: { enable: true, format: '${point.x}: <b>${point.y} ใบ</b>' },
  }));
  protected readonly qualityMaxDonutOptions: SfDonutChartOptions = {
    height: '340px',
    innerRadius: '64%',
    radius: '86%',
    palettes: ['#10b981', '#f59e0b', '#f43f5e'],
    legend: { visible: true, position: 'Bottom' },
    tooltip: { enable: true },
    exportable: true,
    exportFileName: 'cockpit-dod-quality',
  };

  protected readonly stageSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.stageAverageData();
    return [
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'inProgressHours', name: 'Dev ทำงาน', fill: '#2746b3' },
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'reviewHours', name: 'รอ/ตรวจ MR', fill: '#7c3aed' },
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'qaHours', name: 'รอ/ตรวจ QA', fill: '#06b6d4' },
    ];
  });
  protected readonly stageChartOptions: SfChartOptions = {
    height: '250px',
    margin: { top: 18, right: 16, bottom: 8, left: 8 },
    legend: { visible: true, position: 'Bottom', textStyle: { color: 'var(--muted)' } },
    tooltip: { enable: true },
    enableAnimation: true,
    exportable: true,
    exportFileName: 'cockpit-stage-aging',
  };

  protected readonly maximizeHeader = computed(() => {
    switch (this.maximizedCard()) {
      case 'combo':
        return 'เจาะลึก: ภาพรวมภาระงานและอัตราความสำเร็จ';
      case 'workload':
        return 'เจาะลึก: สัดส่วนภาระงาน (ตามแผน / นอกแผน / สั่งตรง)';
      case 'trend':
        return 'เจาะลึก: แนวโน้มคะแนนและเส้นวิเคราะห์';
      case 'quality':
        return 'เจาะลึก: คุณภาพส่งมอบรอบแรกและสาเหตุเปิดใบซ้ำ';
      case 'stage':
        return 'เจาะลึก: เวลาค้างแต่ละขั้นตอนแยกตามสายงาน';
      case 'bottlenecks':
        return 'เจาะลึก: งานที่ติดบล็อกและเสี่ยงหลุด SLA';
      default:
        return 'รายละเอียดเจาะลึก';
    }
  });

  protected openMaximize(type: BentoMaximizeType): void {
    this.maximizedCard.set(type);
  }

  protected closeMaximize(): void {
    this.maximizedCard.set(null);
  }

  protected drillToWork(): void {
    void this.workspace.navigateWithFilter(['/work']);
  }

  protected drillToTickets(): void {
    void this.workspace.navigateWithFilter(['/quality/tickets']);
  }

  protected drillToPeople(): void {
    void this.workspace.navigateWithFilter(['/people']);
  }

  // ==========================================
  // Chart drill-down: กดจุด/แท่ง/ชิ้นในกราฟ → รายการใบงานเบื้องหลัง
  // ==========================================

  private closedInMonth(monthKey: string): Ticket[] {
    return this.glanceTickets().filter((t) => t.closed && !!t.closedOn && t.closedOn.slice(0, 7) === monthKey);
  }

  /** แท่ง MD รายเดือน: ใบปิดในเดือนนั้นตามประเภทงานของ series */
  private openWorkloadDrill(monthKey: string, monthLabel: string, kindIndex: number): void {
    const kind = WORKLOAD_KINDS[kindIndex];
    if (!monthKey || !kind) return;
    const tickets = this.closedInMonth(monthKey).filter((t) => workloadKind(t) === kind.kind);
    const md = round1(tickets.reduce((sum, t) => sum + workloadEffort(t), 0));
    this.chartDrill.openTickets(`${kind.label} · ปิดเดือน ${monthLabel}`, tickets, {
      note: `รวม ${md} MD ในกราฟ (MD จริง ถ้าไม่มีใช้ประมาณการ)`,
    });
  }

  /** เส้นอัตรา/ดัชนีรายเดือน: ใบปิดทั้งหมดของเดือนนั้น */
  private openMonthClosedDrill(monthKey: string, monthLabel: string, note: string): void {
    if (!monthKey) return;
    this.chartDrill.openTickets(`ใบงานที่ปิดเดือน ${monthLabel}`, this.closedInMonth(monthKey), { note });
  }

  private onTimeNote(monthKey: string): string {
    const closed = this.closedInMonth(monthKey);
    const onTime = closed.filter((t) => (t.weekOffset ?? 0) <= 0).length;
    return `ส่งตรงเวลา ${onTime}/${closed.length} ใบ`;
  }

  protected onComboPointClick(args: ChartPointArgs): void {
    const row = this.comboOverviewData()[chartPointIndex(args)];
    if (!row) return;
    const series = chartSeriesIndex(args);
    if (series >= 0 && series < WORKLOAD_KINDS.length) {
      this.openWorkloadDrill(row.monthKey, row.month, series);
    } else if (series === 3) {
      this.openMonthClosedDrill(row.monthKey, row.month, this.onTimeNote(row.monthKey));
    } else {
      this.openMonthClosedDrill(row.monthKey, row.month, `ดัชนีคะแนนเฉลี่ย ${row.avgIndex ?? '—'} (เฉลี่ยรายคนจากใบที่ปิดในเดือนนี้)`);
    }
  }

  protected onWorkloadPointClick(args: ChartPointArgs): void {
    const index = this.periodStart() + chartPointIndex(args);
    const row = this.workloadData()[index];
    if (!row) return;
    this.openWorkloadDrill(this.closedMonthKeys()[index] ?? '', row.month, chartSeriesIndex(args));
  }

  protected onTrendPointClick(args: ChartPointArgs): void {
    const index = this.periodStart() + chartPointIndex(args);
    const point = this.olsTrend().points[index];
    const monthKey = this.closedMonthKeys()[index] ?? '';
    if (!point) return;
    this.openMonthClosedDrill(
      monthKey,
      point.month,
      `ดัชนีคะแนนเฉลี่ย ${point.actual ?? '—'} · ${this.onTimeNote(monthKey)}`,
    );
  }

  protected onQualityPointClick(args: ChartPointArgs): void {
    const rows = this.qualityPieData();
    const label = chartPointX(args);
    const row = rows.find((r) => r.label === label) ?? rows[chartPointIndex(args)];
    if (!row) return;
    const tickets = this.glanceTickets().filter((t) => t.closed && qualityBucket(t) === row.bucket);
    this.chartDrill.openTickets(`ใบปิด · ${row.label}`, tickets, { note: `${row.pct}% ของใบปิด` });
  }

  /** ส่วนประกอบคะแนนใบ: ใบปิดทุกใบเรียงจากคะแนนส่วนนั้นต่ำสุด */
  protected onWaterfallPointClick(args: ChartPointArgs): void {
    const part = SCORE_PARTS[chartPointIndex(args)];
    if (!part) return;
    const people = this.scorecard.peopleById();
    const scored = this.scopedTickets()
      .filter((t) => t.closed)
      .map((t) => {
        const s = scoreTicket(t);
        const value = part.part === 'total' ? s.week + s.accuracy + s.review + s.reopen : s[part.part];
        const max =
          part.part === 'total' ? s.max.week + s.max.accuracy + s.max.review + s.max.reopen : s.max[part.part];
        return { t, value: round1(value), max };
      })
      .sort((a, b) => a.value - b.value || a.t.id.localeCompare(b.t.id));
    const avg = scored.length > 0 ? round1(scored.reduce((sum, r) => sum + r.value, 0) / scored.length) : 0;
    const shown = scored.slice(0, CHART_DRILL_ROW_CAP);
    const parts = [`${scored.length.toLocaleString('th-TH')} ใบปิด`, `เฉลี่ย ${avg} คะแนน`, 'เรียงจากคะแนนต่ำสุด'];
    if (shown.length < scored.length) parts.push(`แสดง ${shown.length} ใบแรก`);
    this.chartDrill.open({
      title: `คะแนนใบ · ${part.label}`,
      subtitle: parts.join(' · '),
      rows: shown.map(({ t, value, max }) => ({
        key: t.id,
        ticketId: t.id,
        title: t.title || t.note || t.module || t.id,
        meta: `${t.assigneeId ? people.get(t.assigneeId)?.nickname || t.assigneeId : 'ยังไม่มอบหมาย'} · ${t.id}`,
        personId: t.assigneeId || undefined,
        personName: t.assigneeId ? people.get(t.assigneeId)?.nickname || t.assigneeId : 'ยังไม่ระบุ',
        value: `${value} / ${max} คะแนน`,
      })),
    });
  }

  /** ใบที่ให้ชั่วโมงกับช่วงนั้นของสายงาน — จัดกลุ่มแบบเดียวกับ deriveStageAging (ไม่รวมชั่วโมงติดบล็อก) */
  private stageContributors(trackLabel: string, stage: StageKey, finishedOnly = false): Ticket[] {
    const tickets = this.scopedTickets();
    const personMap = new Map(this.scorecard.people().map((p) => [p.id, p]));
    const ticketMap = new Map(tickets.map((t) => [t.id, t]));
    const labelOf = (t: Ticket) => trackDisplayLabel(personMap.get(t.assigneeId)?.track ?? t.track);
    const logged = new Set<string>();
    const ids = new Set<string>();
    for (const log of this.scorecard.stageLogs()) {
      const ticket = ticketMap.get(log.ticketId);
      if (!ticket) continue;
      logged.add(ticket.id);
      if (labelOf(ticket) !== trackLabel) continue;
      if (log.blockerFlag && log.blockerFlag !== 'NONE') continue;
      // An open log has no hours yet (deriveStageAging counts it as 0), so it is not in the average.
      if (finishedOnly && !(log.durationHours != null && log.durationHours > 0)) continue;
      if (stageOfStatus(log.toStatus) === stage) ids.add(ticket.id);
    }
    for (const t of tickets) {
      if (t.closed || logged.has(t.id) || labelOf(t) !== trackLabel) continue;
      if (stageOfStatus(workflowStatusOf(t)) === stage) ids.add(t.id);
    }
    return tickets.filter((t) => ids.has(t.id));
  }

  /** คลิก Stage Aging → รายการใบงานของสายงานและช่วงนั้น */
  protected onStagePointClick(args: ChartPointArgs): void {
    const row = this.stageAverageData()[chartPointIndex(args)];
    const series = STAGE_SERIES[chartSeriesIndex(args)] ?? STAGE_SERIES[0];
    if (!row) return;
    const hours =
      series.stage === 'dev' ? row.inProgressHours : series.stage === 'review' ? row.reviewHours : row.qaHours;
    const contributors = this.stageContributors(row.track, series.stage);
    this.chartDrill.openTickets(`${series.label} · สายงาน ${row.track}`, contributors, {
      note: `เฉลี่ย ${round1(hours)} ชั่วโมงต่อใบ จาก ${contributors.length.toLocaleString('th-TH')} ใบ`,
      more: { label: 'ดูในรายการใบงาน', commands: ['/work/list'], queryParams: { track: row.track } },
    });
  }
}
