import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { WorkspaceFilter } from '../../core/workspace-filter';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { currentViewer, effectiveRole } from '../../core/admin-settings';
import {
  FilterChipOption,
  FilterChipsComponent,
  HeroBandComponent,
  HeroBandMetric,
  KpiStatCardComponent,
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
import { mdCompositionTrend, MdCompositionPoint, scoreWaterfall } from '../../core/dashboard-charts';
import { computeHandoffSlaSummary, computeQualityAuditSummary } from '../../core/multi-team';
import { Ticket } from '../../core/models';
import { INDEX_TARGET } from '../../core/scoring';
import { ScorecardService } from '../../core/scorecard.service';
import { TicketDetailService } from '../../core/ticket-detail.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { evaluatePolicySla } from '../../../../shared/domain/policy-sla';
import { filterTicketsByWorkspace } from '../../../../shared/domain/workspace-scope';
import { todayInBangkok } from '../../../../shared/domain/workflow';

export type BentoMaximizeType = 'workload' | 'trend' | 'combo' | 'quality' | 'stage' | 'bottlenecks' | null;

interface OlsTrendPoint {
  month: string;
  actual: number;
  ols: number;
  target: number;
}

interface QualityPiePoint {
  label: string;
  count: number;
  pct: number;
  color: string;
}

@Component({
  selector: 'app-cockpit',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    ButtonModule,
    SfTooltipComponent,
    HeroBandComponent,
    FilterChipsComponent,
    SectionCardComponent,
    KpiStatCardComponent,
    StatusBadgeComponent,
    SfChartComponent,
    SfDonutChartComponent,
    SfDialogComponent,
    OverviewGlanceComponent,
  ],
  templateUrl: './cockpit.html',
  styleUrl: './cockpit.scss',
})
export class CockpitPage implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  protected readonly scorecard = inject(ScorecardService);
  protected readonly theme = inject(ThemeService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly ticketDetail = inject(TicketDetailService);

  @ViewChild('cockpitRoot') private cockpitRoot?: ElementRef<HTMLElement>;

  constructor() {
    effect(() => {
      const tv = this.isTvMode();
      if (typeof document !== 'undefined') {
        document.body.classList.toggle('cockpit-tv-active', tv);
      }
    });
  }

  /** True when viewing as Member (or legacy /me/cockpit); false for Lead/Admin team & org cockpit */
  protected readonly isMine = computed(
    () => this.route.snapshot.data['scope'] === 'mine' || effectiveRole() === 'member',
  );
  protected readonly role = effectiveRole;

  // Viewport & Presentation States
  protected readonly isTvMode = signal(false);
  protected readonly isFullscreen = signal(false);
  protected readonly maximizedCard = signal<BentoMaximizeType>(null);

  // Advanced Visual Controls
  protected readonly periodFilter = signal<'ALL' | '6M' | '3M' | '2M'>('ALL');
  protected readonly periodChipOptions: FilterChipOption[] = [
    { id: 'ALL', label: 'ทั้งหมด' },
    { id: '6M', label: '6 เดือน' },
    { id: '3M', label: '3 เดือน' },
    { id: '2M', label: '2 เดือน' },
  ];
  protected readonly viewMode = signal<'combo' | 'split'>('combo');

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
    const filtered = this.workspace.applyToTickets(this.scorecard.tickets(), this.scorecard.people());
    if (!this.isMine()) {
      return filtered;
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
      this.scorecard.tickets(),
      this.scorecard.people(),
      scope,
      this.workspace.activeCycle(),
    );
    if (!this.isMine()) {
      return filtered;
    }
    const myId = this.activePerson().id;
    return filtered.filter((ticket) => ticket.assigneeId === myId);
  });

  protected readonly glancePeople = computed(() => {
    const people = this.workspace.applyToPeople(this.scorecard.people());
    if (!this.isMine()) {
      return people;
    }
    const myId = this.activePerson().id;
    return people.filter((person) => person.id === myId);
  });

  protected readonly glanceScopeLabel = computed(() => {
    if (this.isMine()) {
      return 'งานของฉัน';
    }
    const team = this.workspace.teamOptions().find((row) => row.value === this.workspace.teamId());
    return team?.value ? team.text : 'ทุกทีม';
  });

  protected readonly canOpenHandoff = computed(() => this.role() !== 'member');

  // ==========================================
  // Hero KPI Calculations
  // ==========================================
  protected readonly heroKpis = computed(() => {
    const active = this.scopedTickets().filter((t) => !t.closed);
    const allScoped = this.glanceTickets();
    const closed = allScoped.filter((t) => t.closed);

    // 1. Score / Index
    let mainScore = 0;
    if (this.isMine()) {
      const myRow = this.scorecard.personRows().find((p) => p.id === this.activePerson().id);
      mainScore = myRow && myRow.index > 0 ? Math.round(myRow.index * 10) / 10 : 0;
    } else {
      const teamPeople = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
      const scoredRows = this.scorecard
        .personRows()
        .filter((p) => p.index > 0 && teamPeople.has(p.id));
      mainScore =
        scoredRows.length > 0
          ? Math.round((scoredRows.reduce((sum, p) => sum + p.index, 0) / scoredRows.length) * 10) / 10
          : 0;
    }

    // 2. Sprint Pace & WIP (ใช้ค่า Estimate จริง ไม่สมมติ 1 MD ต่อใบที่ว่าง)
    const activeWipMd = Math.round(active.reduce((sum, t) => sum + (t.estimateMd || 0), 0) * 10) / 10;
    const openMissingEstimateCount = active.filter((t) => !(t.estimateMd > 0)).length;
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
      openMissingEstimateCount,
      closedTotalMd,
      closedCount: closed.length,
      onTimeRate,
      firstTimeRightRate: ftRate,
      defectEscapeCount: qualityReport.kpis.bugEscapeCount,
    };
  });

  protected readonly dataLoading = computed(
    () => this.scorecard.bootstrapState() === 'loading' || !this.scorecard.apiReady(),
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
        return 'ทั้งชุดที่โหลดในตัวกรองปัจจุบัน';
    }
  });

  protected readonly workloadChartSubtitle = computed(() => {
    const gap = this.closedMissingEffort();
    const base =
      'แกนซ้าย: ภาระงานสะสม (Stacked Column) · แกนขวา: อัตรา On-Time % และดัชนีคะแนน (Line) · ' +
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
      kpis.openMissingEstimateCount > 0 ? ` · ขาด Est ${kpis.openMissingEstimateCount} ใบ` : '';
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
        value: kpis.activeWipMd,
        unit: 'MD',
        hint: `${kpis.activeCount} ใบเปิด${missingEstHint || ` · ปิดแล้ว ${kpis.closedCount} ใบ`}`,
      },
      {
        label: 'ส่งมอบตรงเวลา',
        value: kpis.onTimeRate,
        unit: '%',
        hint: `เป้า 90% · ${this.periodScopeHint()}`,
      },
      {
        label: 'คุณภาพส่งมอบ',
        value: kpis.firstTimeRightRate,
        unit: '%',
        hint: `FTR · หลุด Prod ${kpis.defectEscapeCount} ใบ`,
      },
    ];
  });

  // ==========================================
  // Chart 1: Workload Composition (Planned vs Unplanned vs MD Mandate)
  // ==========================================
  protected readonly workloadData = computed<MdCompositionPoint[]>(() =>
    mdCompositionTrend(this.glanceTickets()),
  );

  // ==========================================
  // Chart 2: Delivery Trendline & OLS Regression (computed from real closed tickets)
  // ==========================================
  protected readonly olsTrend = computed<{ points: OlsTrendPoint[]; slopeText: string; isPositive: boolean }>(() => {
    const raw = this.workloadData();
    const n = raw.length;
    if (n === 0) {
      return { points: [], slopeText: '+0.0/เดือน', isPositive: true };
    }

    const closed = this.glanceTickets().filter((t) => t.closed);
    const byMonth = new Map<string, { onTime: number; total: number }>();
    for (const t of closed) {
      const m = String(t.closedOn ?? '').slice(0, 7);
      if (!m) continue;
      const cur = byMonth.get(m) ?? { onTime: 0, total: 0 };
      cur.total++;
      if ((t.weekOffset ?? 0) <= 0) cur.onTime++;
      byMonth.set(m, cur);
    }

    const points: OlsTrendPoint[] = raw.map((d) => {
      const stats = byMonth.get(d.month);
      const efficiency = d.totalMd > 0 ? (d.plannedMd / d.totalMd) * 100 : 0;
      const onTime = stats && stats.total > 0 ? (stats.onTime / stats.total) * 100 : efficiency;
      const score = Math.min(100, Math.max(0, Math.round(onTime * 0.6 + efficiency * 0.4)));
      return {
        month: d.month,
        actual: score,
        ols: score,
        target: INDEX_TARGET,
      };
    });

    // Compute Ordinary Least Squares (OLS)
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += points[i].actual;
      sumXY += i * points[i].actual;
      sumXX += i * i;
    }
    const meanX = sumX / n;
    const meanY = sumY / n;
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
  protected readonly comboOverviewData = computed(() => {
    const workload = this.workloadData();
    const ols = this.olsTrend().points;
    const filter = this.periodFilter();

    let sliceLen = workload.length;
    if (filter === '2M') sliceLen = Math.min(workload.length, 2);
    else if (filter === '3M') sliceLen = Math.min(workload.length, 3);
    else if (filter === '6M') sliceLen = Math.min(workload.length, 6);

    const rawSlice = workload.slice(workload.length - sliceLen);
    const olsSlice = ols.slice(ols.length - sliceLen);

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
      const stats = monthOnTime.get(w.month);
      const onTimeRate =
        stats && stats.total > 0 ? Math.round((stats.onTime / stats.total) * 100) : 0;
      return {
        month: w.month,
        plannedMd: w.plannedMd,
        unplannedGeneralMd: w.unplannedGeneralMd,
        mdMandateMd: w.mdMandateMd,
        totalMd: w.totalMd,
        onTimeRate,
        avgIndex: o?.actual ?? 0,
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

    const escape = closed.filter((t) => (t.reopenCount ?? 0) > 1).length;
    const firstTime = closed.filter((t) => (t.reviewRounds ?? 0) <= 1 && (t.reopenCount ?? 0) === 0).length;
    const rework = Math.max(0, closed.length - firstTime - escape);
    const total = closed.length;

    return [
      { label: 'ผ่านรอบแรก (FTR)', count: firstTime, pct: Math.round((firstTime / total) * 100), color: '#10b981' },
      { label: 'รีวิวซ้ำ (Rework)', count: rework, pct: Math.round((rework / total) * 100), color: '#f59e0b' },
      { label: 'เปิดแก้ซ้ำ (Escape)', count: escape, pct: Math.round((escape / total) * 100), color: '#ef4444' },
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

  // ==========================================
  // Insights / Risk Radar Bottlenecks
  // ==========================================
  protected readonly bottleneckItems = computed(() => {
    const tickets = this.scopedTickets();
    const active = tickets.filter((t) => !t.closed);
    const today = todayInBangkok();
    const blockers = active.filter((t) => t.blocker || t.isPaused);
    const slaBreaches = active.filter((t) => evaluatePolicySla(t, today).state === 'breached');
    const slaAlerts = active.filter((t) => evaluatePolicySla(t, today).state === 'alert-due');
    const overruns = active.filter((t) => (t.workingDaysLeft ?? 1) < 0 || (t.actualMd > t.estimateMd && t.estimateMd > 0));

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
    this.ticketDetail.open(id);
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
          : `On-time ${kpis.onTimeRate}% · คุณภาพ ${kpis.firstTimeRightRate}% ต่ำกว่าเป้า`,
      };
    }
    if (kpis.onTimeRate >= 90 && kpis.firstTimeRightRate >= 85 && kpis.mainScore >= INDEX_TARGET) {
      return {
        label: 'HEALTHY',
        tone: 'good' as const,
        hint: `ดัชนี ${kpis.mainScore} · WIP ${kpis.activeWipMd} MD · ปิดแล้ว ${kpis.closedCount} ใบ`,
      };
    }
    return {
      label: 'Stable',
      tone: 'info' as const,
      hint: `ส่งมอบ ${kpis.onTimeRate}% · DoD ${kpis.firstTimeRightRate}% · เป้า On-time 90%`,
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
    title: 'Man-day (MD)',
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
  protected readonly rateAxis = {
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
        start: 90,
        size: 2,
        sizeType: 'Pixel' as const,
        color: 'rgba(34, 197, 94, 0.6)',
        dashArray: '4,4',
        text: 'เป้า On-Time 90%',
        horizontalAlignment: 'Start' as const,
        textStyle: { color: '#22c55e', size: '10px', fontWeight: 'bold' },
      },
    ],
  };
  protected readonly horizontalCategoryAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    lineStyle: { width: 0 },
    labelStyle: { color: 'var(--muted)' },
  };
  protected readonly hoursAxis = {
    title: 'ชั่วโมง (Hours)',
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
      { type: 'StackingColumn', dataSource: data, xName: 'month', yName: 'plannedMd', name: 'Planned MD (ในแผน)', fill: '#2746b3' },
      { type: 'StackingColumn', dataSource: data, xName: 'month', yName: 'unplannedGeneralMd', name: 'Unplanned ทั่วไป', fill: '#0d9488' },
      { type: 'StackingColumn', dataSource: data, xName: 'month', yName: 'mdMandateMd', name: '⚡ งานสั่งตรงจาก MD', fill: '#f59e0b' },
      { type: 'Line', yAxisName: 'rateAxis', dataSource: data, xName: 'month', yName: 'onTimeRate', name: 'ส่งมอบตรงเวลา (%)', width: 2.5, fill: '#10b981', marker: { visible: true, width: 6, height: 6, fill: '#10b981' } },
      { type: 'Line', yAxisName: 'rateAxis', dataSource: data, xName: 'month', yName: 'avgIndex', name: 'ดัชนีคะแนนจริง', width: 2, dashArray: '4,4', fill: '#7c3aed', marker: { visible: true, width: 5, height: 5, fill: '#7c3aed' } },
    ];
  });
  protected readonly comboChartOptions: SfChartOptions = {
    height: '290px',
    margin: { top: 24, right: 20, bottom: 8, left: 8 },
    axes: [this.rateAxis],
    legend: { visible: true, position: 'Bottom', textStyle: { color: 'var(--muted)' } },
    tooltip: { enable: true },
    enableAnimation: true,
    exportable: true,
    exportFileName: 'cockpit-overview-combo',
  };
  protected readonly comboMaxOptions: SfChartOptions = { ...this.comboChartOptions, height: '380px', legend: { visible: true, position: 'Top' } };

  protected readonly workloadSeries = computed<SfChartSeriesConfig[]>(() => {
    const data = this.workloadData();
    return [
      { type: 'StackingArea', dataSource: data, xName: 'month', yName: 'plannedMd', name: 'Planned (ในแผน)', fill: '#2746b3', opacity: 0.85 },
      { type: 'StackingArea', dataSource: data, xName: 'month', yName: 'unplannedGeneralMd', name: 'Unplanned ทั่วไป', fill: '#0d9488', opacity: 0.85 },
      { type: 'StackingArea', dataSource: data, xName: 'month', yName: 'mdMandateMd', name: '⚡ งานสั่งตรงจาก MD', fill: '#f59e0b', opacity: 0.95 },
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
    const pts = this.olsTrend().points;
    return [
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'actual', name: 'ดัชนีคะแนนจริง', width: 2.5, fill: '#3b82f6', marker: { visible: true, width: 6, height: 6, fill: '#3b82f6' } },
      { type: 'Line', dataSource: pts, xName: 'month', yName: 'ols', name: 'เส้นแนวโน้ม OLS', width: 2.2, dashArray: '4,4', fill: '#a855f7' },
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
    centerSubLabel: 'FTR',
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
    const data = this.stageAgingData();
    return [
      { type: 'StackingBar', dataSource: data, xName: 'track', yName: 'devHours', name: 'Dev ทำงาน', fill: '#2746b3' },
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
        return 'เจาะลึก: ภาพรวมภาระงานและอัตราความสำเร็จ (Dual-Axis Overview Combo)';
      case 'workload':
        return 'เจาะลึก: สัดส่วนภาระงาน (ตามแผน / นอกแผน / สั่งตรง)';
      case 'trend':
        return 'เจาะลึก: แนวโน้มคะแนนและเส้นวิเคราะห์';
      case 'quality':
        return 'เจาะลึก: คุณภาพส่งมอบรอบแรกและสาเหตุเปิดใบซ้ำ';
      case 'stage':
        return 'เจาะลึก: เวลาค้างแต่ละขั้นตอนแยกตามสายงาน';
      case 'bottlenecks':
        return 'เจาะลึก: งานที่ติดบล็อกและคำแนะนำ'
      default:
        return 'รายละเอียดเจาะลึก';
    }
  });

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      if (this.isFullscreen()) {
        this.exitFullscreen();
      }
      if (this.isTvMode()) {
        this.isTvMode.set(false);
      }
    }
  };

  private readonly onFullscreenChange = (): void => {
    if (typeof document !== 'undefined') {
      this.isFullscreen.set(Boolean(document.fullscreenElement));
    }
  };

  ngOnInit(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', this.onFullscreenChange);
    }
  }

  ngOnDestroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', this.onFullscreenChange);
      document.body.classList.remove('cockpit-tv-active');
    }
  }

  protected toggleTvMode(): void {
    this.isTvMode.update((v) => !v);
  }

  protected toggleFullscreen(): void {
    if (typeof document === 'undefined') return;
    if (!document.fullscreenElement) {
      this.cockpitRoot?.nativeElement
        .requestFullscreen()
        .then(() => {
          this.isFullscreen.set(true);
        })
        .catch(() => {
          this.isTvMode.set(true);
        });
    } else {
      document
        .exitFullscreen()
        .then(() => {
          this.isFullscreen.set(false);
        })
        .catch(() => {
          this.isFullscreen.set(false);
        });
    }
  }

  private exitFullscreen(): void {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document
        .exitFullscreen()
        .then(() => {
          this.isFullscreen.set(false);
        })
        .catch(() => {
          this.isFullscreen.set(false);
        });
    }
  }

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

  /** คลิก Stage Aging → ตั้งสายงานแล้วไปรายการงาน */
  protected onStagePointClick(args: { point?: { x?: unknown } }): void {
    const track = String(args.point?.x ?? '').trim();
    if (track) {
      this.workspace.setTrack(track);
    }
    void this.workspace.navigateWithFilter(['/work/list']);
  }
}
