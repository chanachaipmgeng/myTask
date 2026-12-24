import { pageCrumb, pageName } from '../../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../../shared/sf/sf-tooltip/sf-tooltip';
import { ApiClient, RubricChangeDto } from '../../../core/api-client';
import { currentSession } from '../../../core/session';
import { hoursPerMd } from '../../../core/admin-settings';
import {
  DEFAULT_RUBRICS,
  RubricCategory,
  RubricDefinition,
  RubricExample,
  sizingExamplesFor,
} from '../../../core/rubrics';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { ThemeService } from '../../../core/theme.service';
import { PageHeadComponent } from '../../../shared/ui/page-head/page-head';
import { formatDateOnly, formatDateTime } from '../../../shared/ui/date-format';
import { PageWorkspaceComponent } from '../../../shared/ui/page-workspace/page-workspace';
import { SectionCardComponent } from '../../../shared/ui/section-card/section-card';
import { KpiStatCardComponent } from '../../../shared/kpi-stat-card/kpi-stat-card';
import { FilterChipsComponent, FilterChipOption } from '../../../shared/ui/filter-chips/filter-chips';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../../shared/sf/sf-grid/sf-grid';
import { SfDialogComponent } from '../../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import { SfTextBoxComponent } from '../../../shared/sf/sf-textbox/sf-textbox';
import { INDEX_TARGET, scorePerson, validateTicketScoringParams } from '../../../core/scoring';
import { trackWeights } from '../../../core/admin-settings';
import { INDEX_WEIGHTS_SOURCE_LABEL, isReadOnlyRubric } from '../../../../../shared/domain/index-rubric';

interface RubricGridRow {
  rubric_id: string;
  category: string;
  applicable_track: string;
  title: string;
  description: string;
  paramsSummary: string;
  is_active: boolean;
  version: string;
}

export interface TrackSizingGuideline {
  size: 'XS' | 'S' | 'M' | 'L' | 'XL';
  sp: number;
  baseMd: number;
  focusHours: number;
  tolerance: string;
  badgeTone: 'teal' | 'info' | 'primary' | 'warning' | 'coral';
  trackTitle: string;
}

export const TRACK_SIZING_GUIDELINES: TrackSizingGuideline[] = [
  {
    size: 'XS',
    sp: 1,
    baseMd: 0.25,
    focusHours: 1.5,
    tolerance: '±0.5 MD หรือ [0.5 - 2.0] เท่า',
    badgeTone: 'teal',
    trackTitle: 'Quick Fix / เล็กมาก',
  },
  {
    size: 'S',
    sp: 2,
    baseMd: 0.5,
    focusHours: 3.0,
    tolerance: '±0.5 MD หรือ [0.5 - 2.0] เท่า',
    badgeTone: 'info',
    trackTitle: 'Standard Small / ขนาดเล็ก',
  },
  {
    size: 'M',
    sp: 3,
    baseMd: 1.0,
    focusHours: 6.0,
    tolerance: '[0.8 - 1.5] เท่า',
    badgeTone: 'primary',
    trackTitle: 'Feature Module / ขนาดกลาง',
  },
  {
    size: 'L',
    sp: 5,
    baseMd: 2.0,
    focusHours: 12.0,
    tolerance: '[0.85 - 1.3] เท่า',
    badgeTone: 'warning',
    trackTitle: 'Complex Module / ขนาดใหญ่',
  },
  {
    size: 'XL',
    sp: 8,
    baseMd: 3.0,
    focusHours: 18.0,
    tolerance: '[0.85 - 1.3] เท่า',
    badgeTone: 'coral',
    trackTitle: 'Major Spike / ขนาดใหญ่มาก',
  },
];

@Component({
  selector: 'app-admin-rubrics',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    FormsModule,
    SfButtonComponent,
    SfTooltipComponent,
    PageHeadComponent,
    PageWorkspaceComponent,
    KpiStatCardComponent,
    SectionCardComponent,
    FilterChipsComponent,
    SfGridComponent,
    SfDialogComponent,
    SfDropdownComponent,
    SfTextBoxComponent,
  ],
  templateUrl: './admin-rubrics.html',
  host: {
    '(window:keydown.escape)': 'onEscapeKey($event)',
  },
})
export class AdminRubricsPage implements OnInit {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  protected readonly formatDateOnly = formatDateOnly;
  protected readonly formatDateTime = formatDateTime;
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);
  protected readonly hoursPerMd = hoursPerMd;

  protected onEscapeKey(ev: Event): void {
    const openPopup = document.querySelector(
      '.e-ddl.e-popup-open, .e-datepicker.e-popup-open, .e-daterangepicker.e-popup-open',
    );
    if (openPopup) return;
    if (this.drawerOpen()) {
      ev.preventDefault();
      this.closeDrawer();
      return;
    }
    if (this.simDialogOpen()) {
      ev.preventDefault();
      this.closeSimulator();
    }
  }

  protected readonly rubrics = signal<RubricGridRow[]>([]);
  protected readonly rawRubrics = signal<RubricDefinition[]>([]);
  private readonly destroyRef = inject(DestroyRef);

  /** KPI cards read the active rubrics instead of fixed text. */
  protected readonly sizingKpi = computed(() => {
    const sizing = this.rawRubrics().filter((r) => r.is_active && r.category === 'SIZING');
    const keys = new Set<string>();
    const mds: number[] = [];
    for (const r of sizing) {
      const key = r.rubric_id.split('-').pop() ?? '';
      if (['XS', 'S', 'M', 'L', 'XL'].includes(key)) keys.add(key);
      const md = Number((r.params as { base_md?: unknown }).base_md);
      if (Number.isFinite(md) && md > 0) mds.push(md);
    }
    const order = ['XS', 'S', 'M', 'L', 'XL'];
    const sizes = order.filter((k) => keys.has(k));
    const range = mds.length ? ` (${Math.min(...mds)} - ${Math.max(...mds)} MD)` : '';
    return {
      value: sizes.length ? `${sizes.length} ระดับ` : '—',
      hint: sizes.length ? sizes.join(', ') + range : 'ยังไม่มีเกณฑ์ขนาดที่เปิดใช้',
    };
  });

  protected readonly ticketScoreKpi = computed(() => {
    const active = this.rawRubrics().filter((r) => r.is_active && r.category === 'TICKET_SCORE');
    const rubric = active.find((r) => !r.applicable_track || r.applicable_track === 'ALL') ?? active[0];
    if (!rubric) return { value: '—', hint: 'ยังไม่มีเกณฑ์คะแนนใบงานที่เปิดใช้' };
    const p = rubric.params as Partial<Record<'ontime_weight' | 'accuracy_weight' | 'review_weight' | 'reopen_weight', number>>;
    const total = [p.ontime_weight, p.accuracy_weight, p.review_weight, p.reopen_weight].reduce<number>(
      (sum, v) => sum + (Number(v) || 0),
      0,
    );
    return {
      value: `${total} คะแนน`,
      hint: `On-time ${p.ontime_weight ?? 0} · Accuracy ${p.accuracy_weight ?? 0} · Review ${p.review_weight ?? 0} · Reopen ${p.reopen_weight ?? 0}`,
    };
  });

  /** The index target the scoring engine actually uses (rubric target_score is reference only). */
  protected readonly indexTarget = INDEX_TARGET;
  protected readonly loading = signal(true);

  // ----- Maker-checker (Enterprise P2 #15) -----
  /** True when rubric edits become change requests that another admin must approve. */
  protected readonly approvalRequired = signal(false);
  protected readonly openChanges = signal<RubricChangeDto[]>([]);
  protected readonly changeBusy = signal<number | null>(null);
  protected readonly selfId = computed(() => currentSession()?.person.id ?? '');

  protected async loadChanges(): Promise<void> {
    try {
      const res = await this.api.listRubricChanges('open');
      this.approvalRequired.set(res.approvalRequired);
      this.openChanges.set(res.changes ?? []);
    } catch {
      this.openChanges.set([]);
    }
  }

  /** Field-level differences between the current rubric and a proposal, for the reviewer. */
  protected changeDiff(change: RubricChangeDto): { field: string; before: string; after: string }[] {
    const show = (v: unknown) => (v === undefined || v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    const before = change.before ?? {};
    const after = change.proposed ?? {};
    const rows: { field: string; before: string; after: string }[] = [];
    for (const key of ['title', 'is_active', 'applicable_track', 'category']) {
      if (key in after && show(after[key]) !== show(before[key])) {
        rows.push({ field: key, before: show(before[key]), after: show(after[key]) });
      }
    }
    const bp = (before['params'] ?? {}) as Record<string, unknown>;
    const ap = (after['params'] ?? {}) as Record<string, unknown>;
    for (const key of [...new Set([...Object.keys(bp), ...Object.keys(ap)])].sort()) {
      if ('params' in after && show(ap[key]) !== show(bp[key])) {
        rows.push({ field: `params.${key}`, before: show(bp[key]), after: show(ap[key]) });
      }
    }
    return rows;
  }

  protected async decideChange(change: RubricChangeDto, action: 'approve' | 'reject' | 'cancel'): Promise<void> {
    this.changeBusy.set(change.id);
    try {
      const res =
        action === 'approve'
          ? await this.api.approveRubricChange(change.id)
          : action === 'reject'
            ? await this.api.rejectRubricChange(change.id)
            : await this.api.cancelRubricChange(change.id);
      const status = res.request.status;
      const label =
        status === 'applied'
          ? 'อนุมัติและใช้เกณฑ์ใหม่แล้ว คะแนนจะคำนวณใหม่ภายใน 5 นาที'
          : status === 'approved'
            ? `อนุมัติแล้ว จะมีผลวันที่ ${res.request.effectiveFrom}`
            : status === 'rejected'
              ? 'ปฏิเสธคำขอแล้ว'
              : 'ยกเลิกคำขอแล้ว';
      this.notice.success(label, `เกณฑ์ ${change.rubricId}`);
      await Promise.all([this.loadChanges(), this.loadRubrics()]);
    } catch (err: any) {
      this.notice.error(err?.message || 'ดำเนินการกับคำขอไม่สำเร็จ', `เกณฑ์ ${change.rubricId}`);
    } finally {
      this.changeBusy.set(null);
    }
  }

  /** Shared toast for a save that either applied or became a change request. */
  private reportSave(res: { ok: boolean; pending?: boolean } | null | undefined, rubricId: string, title: string): boolean {
    if (!res?.ok) {
      this.notice.error('บันทึกเกณฑ์ไม่สำเร็จ');
      return false;
    }
    if (res.pending) {
      this.notice.success('ส่งคำขอแก้เกณฑ์แล้ว ต้องให้ผู้ดูแลอีกคนอนุมัติก่อนจึงจะมีผลกับคะแนน', `เกณฑ์ ${rubricId}`);
      void this.loadChanges();
    } else {
      this.notice.success(`บันทึกเกณฑ์ ${rubricId} (${title}) เรียบร้อยแล้ว`);
    }
    return true;
  }

  // Track filter state (supports ?track=IMP, ?track=RND, etc.)
  protected readonly selectedTrack = signal<string>('ALL');

  // Sizing Guidelines Reference
  protected readonly sizingGuidelines = TRACK_SIZING_GUIDELINES;

  /** ตัวอย่างใบงานของแต่ละขนาด อ่านจาก params.examples ของเกณฑ์ที่บันทึกไว้ (แก้ได้จากฟอร์ม) */
  protected readonly guidelineExamples = computed<Record<string, RubricExample[]>>(() => {
    const rubrics = this.rawRubrics();
    const track = this.selectedTrack();
    return Object.fromEntries(
      TRACK_SIZING_GUIDELINES.map((g) => [g.size, sizingExamplesFor(rubrics, g.size, track)]),
    );
  });

  // Track Filter Chips (ใช้กรองคู่มือตัวอย่างและเกณฑ์เสนอขนาดเฉพาะสายงาน)
  protected readonly trackOptions = computed<FilterChipOption[]>(() => {
    const all = this.rawRubrics().filter((r) => !isReadOnlyRubric(r));
    const countTrack = (t: string) => {
      if (t === 'ALL') return all.length;
      return all.filter((r) => {
        const app = (r.applicable_track ?? 'ALL').toUpperCase();
        return (
          app === t ||
          (t === 'IMP' && app === 'IMPLEMENT') ||
          (t === 'RND' && app === 'RD')
        );
      }).length;
    };

    return [
      { id: 'ALL', label: 'มาตรฐานกลาง (ทุกสาย)', count: countTrack('ALL') },
      { id: 'IMP', label: 'Implement (IMP)', count: countTrack('IMP') },
      { id: 'RND', label: 'R&D (RND)', count: countTrack('RND') },
      { id: 'QA', label: 'QA / Tester', count: countTrack('QA') },
      { id: 'UXBA', label: 'UX / BA', count: countTrack('UXBA') },
      { id: 'SUP', label: 'Support (SUP)', count: countTrack('SUP') },
      { id: 'INFRA', label: 'Infra / DevOps', count: countTrack('INFRA') },
    ];
  });

  /** เกณฑ์กลางที่มีผลต่อสูตรคำนวณคะแนนจริง (ใช้ร่วมกันทุกสายงาน ไม่ขึ้นกับตัวกรองสายงาน) */
  protected readonly coreScoringRubrics = computed(() =>
    this.rubrics().filter((r) => {
      if (isReadOnlyRubric(r)) return false;
      const app = (r.applicable_track ?? 'ALL').toUpperCase();
      return app === 'ALL' || r.rubric_id === 'RUB-TICK-STD';
    }),
  );

  /** เกณฑ์เฉพาะสายงาน (เช่น RUB-SIZE-IMP-M) — ใช้สำหรับตัวอย่าง/คำสำคัญเสนอขนาด */
  protected readonly trackSpecificRubrics = computed(() => {
    const track = this.selectedTrack();
    return this.rubrics().filter((r) => {
      if (isReadOnlyRubric(r)) return false;
      const app = (r.applicable_track ?? 'ALL').toUpperCase();
      if (app === 'ALL' || r.rubric_id === 'RUB-TICK-STD') return false;
      if (track === 'ALL') return true;
      return app === track || (track === 'IMP' && app === 'IMPLEMENT') || (track === 'RND' && app === 'RD');
    });
  });

  /** Filtered Rubrics computed by selectedTrack */
  protected readonly filteredRubrics = computed(() => {
    const track = this.selectedTrack();
    const list = this.rubrics().filter((r) => !isReadOnlyRubric(r));
    if (track === 'ALL') return list;
    return list.filter((r) => {
      const app = (r.applicable_track ?? 'ALL').toUpperCase();
      return app === 'ALL' || app === track || app.includes(track);
    });
  });

  protected openScoringSettings(): void {
    void this.router.navigate(['/admin'], { queryParams: { tab: 'scoring' } });
  }

  // Drawer (Side-over Panel) State
  protected readonly drawerOpen = signal<boolean>(false);
  protected readonly drawerMode = signal<'create' | 'edit'>('create');
  protected readonly drawerSaving = signal<boolean>(false);
  protected readonly drawerRubricId = signal<string>('');
  protected readonly drawerCategory = signal<RubricCategory>('SIZING');
  protected readonly drawerTitle = signal<string>('');
  protected readonly drawerTrack = signal<string>('ALL');
  protected readonly drawerDescription = signal<string>('');
  protected readonly drawerIsActive = signal<boolean>(true);
  protected readonly drawerCategoryOptions = computed(() => {
    const options = [
      { text: 'SIZING (กรอบขนาดงาน)', value: 'SIZING' },
      { text: 'TICKET_SCORE (คะแนนใบงาน 100)', value: 'TICKET_SCORE' },
    ];
    // EXCEPTION และ PERSON_INDEX แสดงเฉพาะเมื่อเปิดแถวเดิมที่มีอยู่แล้ว
    if (this.drawerCategory() === 'EXCEPTION') {
      return [...options, { text: 'EXCEPTION (ข้อยกเว้นพิเศษ · ยังไม่ใช้ในสูตร)', value: 'EXCEPTION' }];
    }
    if (this.drawerCategory() === 'PERSON_INDEX') {
      return [...options, { text: 'PERSON_INDEX (ดัชนีรายคน · อ่านอย่างเดียว)', value: 'PERSON_INDEX' }];
    }
    return options;
  });

  /** จริงเมื่อกำลังตั้งเกณฑ์ SIZING แบบเฉพาะสายงาน (มีผลเฉพาะตัวอย่าง/คำสำคัญเสนอขนาด) */
  protected readonly drawerIsTrackSpecificSizing = computed(
    () => this.drawerCategory() === 'SIZING' && this.drawerTrack() !== 'ALL',
  );
  protected readonly drawerTrackOptions = [
    { text: 'ALL (ทุกสายงาน)', value: 'ALL' },
    { text: 'IMP (Implement)', value: 'IMP' },
    { text: 'RND (R&D)', value: 'RND' },
    { text: 'QA (QA / Tester)', value: 'QA' },
    { text: 'UXBA (UX / BA)', value: 'UXBA' },
    { text: 'SUP (Support)', value: 'SUP' },
    { text: 'INFRA (Infra / DevOps)', value: 'INFRA' },
  ];
  protected readonly toleranceModeOptions = [
    { text: 'RATIO (อิงอัตราส่วน Actual / Est)', value: 'RATIO' },
    { text: 'ABSOLUTE (อิงส่วนต่างวัน ±MD)', value: 'ABSOLUTE' },
  ];
  /** params เดิมของเกณฑ์ที่กำลังแก้ — คงคีย์ที่ฟอร์มไม่ได้แสดงไว้ ไม่ให้หายตอนบันทึก */
  private drawerBaseParams: Record<string, unknown> = {};

  // Drawer Sizing Examples (เอกสารอ้างอิง ไม่มีผลกับคะแนน)
  protected readonly drawerExamples = signal<RubricExample[]>([]);
  protected readonly drawerKeywords = signal<string>('');
  protected readonly newExampleTitle = signal<string>('');
  protected readonly newExampleNote = signal<string>('');

  // Drawer Sizing Params
  protected readonly drawerStoryPoint = signal<number>(1);
  protected readonly drawerBaseMd = signal<number>(0.25);
  protected readonly drawerFocusHours = signal<number>(1.5);
  protected readonly drawerToleranceMode = signal<'RATIO' | 'ABSOLUTE'>('RATIO');
  protected readonly drawerTolMd = signal<number>(0.5);
  protected readonly drawerMinRatio = signal<number>(0.5);
  protected readonly drawerMaxRatio = signal<number>(2.0);

  // Drawer Ticket Scoring Params
  protected readonly drawerOnTimeWeight = signal<number>(40);
  protected readonly drawerAccuracyWeight = signal<number>(20);
  protected readonly drawerReviewWeight = signal<number>(20);
  protected readonly drawerReopenWeight = signal<number>(20);
  protected readonly drawerReopenPenalty = signal<number>(10);
  protected readonly drawerWeightSum = computed(
    () =>
      (this.drawerOnTimeWeight() || 0) +
      (this.drawerAccuracyWeight() || 0) +
      (this.drawerReviewWeight() || 0) +
      (this.drawerReopenWeight() || 0),
  );

  // Drawer Person Index Params
  protected readonly drawerDodWeight = signal<number>(40);
  protected readonly drawerSpikeWeight = signal<number>(25);
  protected readonly drawerQuotaWeight = signal<number>(20);
  protected readonly drawerTargetScore = signal<number>(75);

  // Dry-Run Simulator State
  protected readonly simDialogOpen = signal(false);
  protected readonly simSaving = signal(false);
  protected readonly selectedRubricId = signal<string>('RUB-TICK-STD');
  protected readonly simTitle = signal<string>('');
  protected readonly simDescription = signal<string>('');
  protected readonly simIsActive = signal<boolean>(true);

  // Category: TICKET_SCORE
  protected readonly simOnTimeWeight = signal<number>(40);
  protected readonly simAccuracyWeight = signal<number>(20);
  protected readonly simReviewWeight = signal<number>(20);
  protected readonly simReopenWeight = signal<number>(20);
  protected readonly simReopenPenalty = signal<number>(10);

  // Category: SIZING
  protected readonly simStoryPoint = signal<number>(3);
  protected readonly simBaseMd = signal<number>(1.0);
  protected readonly simFocusHours = signal<number>(6.0);
  protected readonly simToleranceMode = signal<'ABSOLUTE' | 'RATIO'>('RATIO');
  protected readonly simTolMd = signal<number>(0.5);
  protected readonly simMinRatio = signal<number>(0.8);
  protected readonly simMaxRatio = signal<number>(1.5);

  // Category: PERSON_INDEX
  protected readonly simDodWeight = signal<number>(40);
  protected readonly simSpikeWeight = signal<number>(25);
  protected readonly simQuotaWeight = signal<number>(20);
  protected readonly simTargetScore = signal<number>(75);

  // Simulation Metrics
  protected readonly simAvgBefore = signal<number>(0);
  protected readonly simAvgAfter = signal<number>(0);
  protected readonly simIncreased = signal<number>(0);
  protected readonly simDecreased = signal<number>(0);
  protected readonly simUnchanged = signal<number>(0);
  protected readonly simGradeBefore = signal<{ a: number; b: number; c: number; d: number }>({ a: 0, b: 0, c: 0, d: 0 });
  protected readonly simGradeAfter = signal<{ a: number; b: number; c: number; d: number }>({ a: 0, b: 0, c: 0, d: 0 });

  // ดัชนีรายคนคิดจากน้ำหนักที่หน้าโควตา & น้ำหนัก ไม่ได้ใช้ params ของเกณฑ์ — จำลองจากที่นี่ไม่มีผล
  protected readonly rubricDropdownOptions = computed(() => {
    return this.rawRubrics().filter((r) => !isReadOnlyRubric(r)).map((r) => ({
      value: r.rubric_id,
      text: `${r.rubric_id} - ${r.title} (${r.category})`,
    }));
  });

  protected readonly currentSimRubric = computed(() => {
    const id = this.selectedRubricId();
    return this.rawRubrics().find((r) => r.rubric_id === id) ?? DEFAULT_RUBRICS[id];
  });

  protected readonly columns: SfGridColumn[] = [
    { field: 'rubric_id', headerText: 'รหัส Rubric', width: 130, isPrimaryKey: true, cellType: 'code' },
    { field: 'category', headerText: 'หมวดหมู่', width: 110, allowEditing: false, textAlign: 'Center', cellType: 'badge' },
    { field: 'applicable_track', headerText: 'สายงาน', width: 95, textAlign: 'Center', cellType: 'code' },
    { field: 'title', headerText: 'ชื่อเกณฑ์', width: 180 },
    { field: 'paramsSummary', headerText: 'สรุปพารามิเตอร์คำนวณ', width: 220, allowEditing: false },
    { field: 'is_active', headerText: 'เปิดใช้งาน', width: 90, displayAsCheckBox: true, type: 'boolean', textAlign: 'Center' },
    { field: 'version', headerText: 'เวอร์ชัน', width: 85, allowEditing: false, textAlign: 'Center', cellType: 'code' },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'admin-rubrics-grid-v2',
    paging: true,
    pageSize: 20,
    allowTextWrap: true,
    excelExport: true,
    gridLines: 'Both',
    exportFileName: 'rubric-registry',
    editSettings: { allowEditing: true, mode: 'Normal', allowEditOnDblClick: false },
    extraToolbar: ['Edit', 'Update', 'Cancel'],
  });

  async ngOnInit(): Promise<void> {
    // Read ?track= query param
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const trackParam = params.get('track');
      if (trackParam) {
        this.selectedTrack.set(trackParam.toUpperCase());
      } else {
        this.selectedTrack.set('ALL');
      }
    });

    await Promise.all([this.loadRubrics(), this.loadChanges()]);
  }

  protected selectTrack(trackId: string): void {
    this.selectedTrack.set(trackId);
    this.router.navigate([], {
      queryParams: { track: trackId === 'ALL' ? null : trackId },
      queryParamsHandling: 'merge',
    });
  }

  protected async loadRubrics(): Promise<void> {
    this.loading.set(true);
    try {
      const res = await this.api.getRubrics();
      const list = res?.rubrics?.length ? res.rubrics : Object.values(DEFAULT_RUBRICS);
      this.scorecard.setRubrics(list);
      this.rawRubrics.set(list);
      this.rubrics.set(this.transformRows(list));
    } catch {
      const fallback = Object.values(DEFAULT_RUBRICS);
      this.rawRubrics.set(fallback);
      this.rubrics.set(this.transformRows(fallback));
    } finally {
      this.loading.set(false);
    }
  }

  protected onRowDoubleClick(args: any): void {
    const id = args?.rowData?.rubric_id;
    if (id) {
      this.openEditDrawer(id);
    }
  }

  // --- Drawer Actions (Create & Edit) ---

  protected openCreateDrawer(category: RubricCategory = 'SIZING', defaultTrack?: string, sizeKey?: string): void {
    const track = defaultTrack ?? (this.selectedTrack() === 'ALL' ? 'ALL' : this.selectedTrack());
    if (category === 'SIZING' && sizeKey) {
      const targetId = track === 'ALL' ? `RUB-SIZE-${sizeKey}` : `RUB-SIZE-${track}-${sizeKey}`;
      if (this.rawRubrics().some((r) => r.rubric_id === targetId)) {
        this.openEditDrawer(targetId);
        return;
      }
    }

    this.drawerMode.set('create');
    this.drawerTrack.set(track);
    this.drawerCategory.set(category);
    this.drawerIsActive.set(true);
    this.drawerBaseParams = {};
    this.drawerExamples.set([]);
    this.drawerKeywords.set('');
    this.resetNewExample();

    if (category === 'SIZING' && sizeKey) {
      const sKey = sizeKey;
      const g = TRACK_SIZING_GUIDELINES.find((x) => x.size === sKey) ?? TRACK_SIZING_GUIDELINES[2];
      this.drawerRubricId.set(track === 'ALL' ? `RUB-SIZE-${sKey}` : `RUB-SIZE-${track}-${sKey}`);
      this.drawerTitle.set(`${g.trackTitle} (${track === 'ALL' ? 'ทุกสายงาน' : track})`);
      this.drawerDescription.set(sizingExamplesFor(this.rawRubrics(), g.size, track)[0]?.title ?? '');
      this.drawerStoryPoint.set(g.sp);
      this.drawerBaseMd.set(g.baseMd);
      this.drawerFocusHours.set(g.focusHours);
      this.drawerToleranceMode.set(sKey === 'XS' || sKey === 'S' ? 'ABSOLUTE' : 'RATIO');
      this.drawerTolMd.set(0.5);
      this.drawerMinRatio.set(sKey === 'XS' || sKey === 'S' ? 0.5 : sKey === 'M' ? 0.8 : 0.85);
      this.drawerMaxRatio.set(sKey === 'XS' || sKey === 'S' ? 2.0 : sKey === 'M' ? 1.5 : 1.3);
    } else if (category === 'SIZING') {
      this.drawerRubricId.set(`RUB-SIZE-CUSTOM-${Date.now().toString().slice(-4)}`);
      this.drawerTitle.set('');
      this.drawerDescription.set('');
      this.drawerStoryPoint.set(1);
      this.drawerBaseMd.set(0.5);
      this.drawerFocusHours.set(3);
      this.drawerToleranceMode.set('RATIO');
      this.drawerTolMd.set(0.5);
      this.drawerMinRatio.set(0.8);
      this.drawerMaxRatio.set(1.5);
    } else {
      this.drawerRubricId.set(`RUB-NEW-${Date.now().toString().slice(-4)}`);
      this.drawerTitle.set('');
      this.drawerDescription.set('');
    }

    this.drawerOpen.set(true);
  }

  protected openEditDrawer(rubricId: string): void {
    const r = this.rawRubrics().find((item) => item.rubric_id === rubricId) ?? DEFAULT_RUBRICS[rubricId];
    if (!r) return;
    if (isReadOnlyRubric(r)) {
      this.notice.info(
        `น้ำหนักดัชนีที่ใช้คิดคะแนนจริงแก้ที่“${INDEX_WEIGHTS_SOURCE_LABEL}”— เกณฑ์นี้แสดงค่าเดียวกันแบบอ่านอย่างเดียว`,
        'เกณฑ์ดัชนีรายคน',
      );
      void this.router.navigate(['/admin/scoring']);
      return;
    }

    this.drawerMode.set('edit');
    this.drawerRubricId.set(r.rubric_id);
    this.drawerCategory.set(r.category);
    this.drawerTrack.set(r.applicable_track ?? 'ALL');
    this.drawerTitle.set(r.title);
    this.drawerDescription.set(r.description);
    this.drawerIsActive.set(r.is_active);

    const p = (r.params ?? {}) as any;
    this.drawerBaseParams = { ...(p as Record<string, unknown>) };
    this.drawerExamples.set(Array.isArray(p.examples) ? (p.examples as RubricExample[]).map((e) => ({ ...e })) : []);
    this.drawerKeywords.set(Array.isArray(p.keywords) ? (p.keywords as string[]).join(', ') : '');
    this.resetNewExample();
    if (r.category === 'SIZING') {
      this.drawerStoryPoint.set(Number(p.story_point ?? 1));
      this.drawerBaseMd.set(Number(p.base_md ?? 0.25));
      this.drawerFocusHours.set(Number(p.focus_hours ?? 1.5));
      this.drawerToleranceMode.set(p.tolerance_mode ?? 'RATIO');
      this.drawerTolMd.set(Number(p.tol_md ?? 0.5));
      this.drawerMinRatio.set(Number(p.min_ratio ?? 0.5));
      this.drawerMaxRatio.set(Number(p.max_ratio ?? 2.0));
    } else if (r.category === 'TICKET_SCORE') {
      this.drawerOnTimeWeight.set(Number(p.ontime_weight ?? 40));
      this.drawerAccuracyWeight.set(Number(p.accuracy_weight ?? 20));
      this.drawerReviewWeight.set(Number(p.review_weight ?? 20));
      this.drawerReopenWeight.set(Number(p.reopen_weight ?? 20));
      this.drawerReopenPenalty.set(Number(p.reopen_penalty ?? 10));
    } else if (r.category === 'PERSON_INDEX') {
      this.drawerDodWeight.set(Number(p.dod_weight !== undefined ? (p.dod_weight > 1 ? p.dod_weight : p.dod_weight * 100) : 40));
      this.drawerSpikeWeight.set(Number(p.spike_weight !== undefined ? (p.spike_weight > 1 ? p.spike_weight : p.spike_weight * 100) : 25));
      this.drawerQuotaWeight.set(Number(p.quota_weight !== undefined ? (p.quota_weight > 1 ? p.quota_weight : p.quota_weight * 100) : 20));
      this.drawerTargetScore.set(Number(p.target_score ?? 75));
    }

    this.drawerOpen.set(true);
  }

  protected setDrawerCategory(value: string): void {
    if (value === 'SIZING' || value === 'TICKET_SCORE' || value === 'EXCEPTION' || value === 'PERSON_INDEX') {
      this.drawerCategory.set(value);
    }
  }

  protected setDrawerTrack(value: string): void {
    if (value) this.drawerTrack.set(value);
  }

  protected setDrawerToleranceMode(value: string): void {
    if (value === 'RATIO' || value === 'ABSOLUTE') this.drawerToleranceMode.set(value);
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  // --- ตัวอย่างใบงานของขนาด (SIZING) ---

  protected addExample(): void {
    const title = this.newExampleTitle().trim();
    if (!title) {
      this.notice.error('กรุณาระบุชื่อใบงานตัวอย่าง');
      return;
    }
    const note = this.newExampleNote().trim();
    const track = this.drawerTrack();
    const example: RubricExample = { title };
    if (note) example.note = note;
    if (track && track !== 'ALL') example.track = track;
    this.drawerExamples.update((list) => [...list, example]);
    this.resetNewExample();
  }

  protected removeExample(index: number): void {
    this.drawerExamples.update((list) => list.filter((_, i) => i !== index));
  }

  private resetNewExample(): void {
    this.newExampleTitle.set('');
    this.newExampleNote.set('');
  }

  private parsedKeywords(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of this.drawerKeywords().split(/[,\n]/)) {
      const word = part.trim();
      const key = word.toLowerCase();
      if (!word || seen.has(key)) continue;
      seen.add(key);
      out.push(word);
    }
    return out;
  }

  protected async saveRubricFromDrawer(): Promise<void> {
    const id = this.drawerRubricId().trim();
    if (!id) {
      this.notice.error('กรุณาระบุรหัส Rubric ID');
      return;
    }
    if (!this.drawerTitle().trim()) {
      this.notice.error('กรุณาระบุชื่อเกณฑ์');
      return;
    }

    this.drawerSaving.set(true);
    try {
      const cat = this.drawerCategory();
      let builtParams: Record<string, unknown> = {};

      if (cat === 'SIZING') {
        builtParams = {
          ...this.drawerBaseParams,
          examples: this.drawerExamples(),
          keywords: this.parsedKeywords(),
          story_point: Number(this.drawerStoryPoint()),
          base_md: Number(this.drawerBaseMd()),
          focus_hours: Number(this.drawerFocusHours()),
          tolerance_mode: this.drawerToleranceMode(),
          tol_md: Number(this.drawerTolMd()),
          min_ratio: Number(this.drawerMinRatio()),
          max_ratio: Number(this.drawerMaxRatio()),
        };
      } else if (cat === 'TICKET_SCORE') {
        builtParams = {
          ...this.drawerBaseParams,
          ontime_weight: Number(this.drawerOnTimeWeight()),
          accuracy_weight: Number(this.drawerAccuracyWeight()),
          review_weight: Number(this.drawerReviewWeight()),
          reopen_weight: Number(this.drawerReopenWeight()),
          reopen_penalty: Number(this.drawerReopenPenalty()),
        };
        const weightError = validateTicketScoringParams(builtParams);
        if (weightError) {
          this.notice.error(weightError, 'น้ำหนักคะแนนไม่ถูกต้อง');
          return;
        }
      } else if (cat === 'PERSON_INDEX') {
        // คง quality_weight / spike_band เดิม (seed ใช้หน่วย % เช่น 15/40) — ไม่เขียนค่าตายตัวทับ
        builtParams = {
          quality_weight: 0.15,
          spike_band_min: 15,
          spike_band_max: 40,
          ...this.drawerBaseParams,
          dod_weight: Number(this.drawerDodWeight()) / 100,
          spike_weight: Number(this.drawerSpikeWeight()) / 100,
          quota_weight: Number(this.drawerQuotaWeight()) / 100,
          target_score: Number(this.drawerTargetScore()),
        };
      } else {
        builtParams = { ...this.drawerBaseParams };
      }

      const payload: Partial<RubricDefinition> = {
        rubric_id: id,
        category: cat,
        applicable_track: this.drawerTrack(),
        title: this.drawerTitle().trim(),
        description: this.drawerDescription().trim(),
        is_active: this.drawerIsActive(),
        params: builtParams,
        version: 'v2026.4',
      };

      const res = this.drawerMode() === 'create'
        ? await this.api.createRubric({ ...payload, reason: 'สร้างเกณฑ์ใหม่จากแบบฟอร์ม' })
        : await this.api.updateRubric(id, { ...payload, reason: 'แก้ไขจากแบบฟอร์มเกณฑ์' });

      if (this.reportSave(res, id, payload.title ?? id)) {
        await this.loadRubrics();
        this.drawerOpen.set(false);
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'เกิดข้อผิดพลาดในการบันทึกเกณฑ์');
    } finally {
      this.drawerSaving.set(false);
    }
  }

  // --- Simulator Actions ---

  protected openSimulator(rubricId?: string): void {
    const id = rubricId ?? this.selectedRubricId();
    this.selectedRubricId.set(id);
    this.populateSimForm(id);
    this.runSimulation();
    this.simDialogOpen.set(true);
  }

  protected closeSimulator(): void {
    this.simDialogOpen.set(false);
  }

  protected onSelectedRubricChange(id: string): void {
    this.selectedRubricId.set(id);
    this.populateSimForm(id);
    this.runSimulation();
  }

  private populateSimForm(id: string): void {
    const r = this.rawRubrics().find((item) => item.rubric_id === id) ?? DEFAULT_RUBRICS[id];
    if (!r) return;
    this.simTitle.set(r.title);
    this.simDescription.set(r.description);
    this.simIsActive.set(r.is_active);
    const p = (r.params ?? {}) as any;
    if (r.category === 'TICKET_SCORE') {
      this.simOnTimeWeight.set(Number(p.ontime_weight ?? 40));
      this.simAccuracyWeight.set(Number(p.accuracy_weight ?? 20));
      this.simReviewWeight.set(Number(p.review_weight ?? 20));
      this.simReopenWeight.set(Number(p.reopen_weight ?? 20));
      this.simReopenPenalty.set(Number(p.reopen_penalty ?? 10));
    } else if (r.category === 'SIZING') {
      this.simStoryPoint.set(Number(p.story_point ?? 3));
      this.simBaseMd.set(Number(p.base_md ?? 1.0));
      this.simFocusHours.set(Number(p.focus_hours ?? 6.0));
      this.simToleranceMode.set(p.tolerance_mode ?? 'RATIO');
      this.simTolMd.set(Number(p.tol_md ?? 0.5));
      this.simMinRatio.set(Number(p.min_ratio ?? 0.8));
      this.simMaxRatio.set(Number(p.max_ratio ?? 1.5));
    } else if (r.category === 'PERSON_INDEX') {
      this.simDodWeight.set(Number(p.dod_weight !== undefined ? (p.dod_weight > 1 ? p.dod_weight : p.dod_weight * 100) : 40));
      this.simSpikeWeight.set(Number(p.spike_weight !== undefined ? (p.spike_weight > 1 ? p.spike_weight : p.spike_weight * 100) : 25));
      this.simQuotaWeight.set(Number(p.quota_weight !== undefined ? (p.quota_weight > 1 ? p.quota_weight : p.quota_weight * 100) : 20));
      this.simTargetScore.set(Number(p.target_score ?? 75));
    }
  }

  private buildSimulatedParams(): Record<string, unknown> {
    const r = this.currentSimRubric();
    if (!r) return {};
    const base = { ...((r.params as Record<string, unknown>) ?? {}) };
    if (r.category === 'TICKET_SCORE') {
      return {
        ...base,
        ontime_weight: Number(this.simOnTimeWeight()),
        accuracy_weight: Number(this.simAccuracyWeight()),
        review_weight: Number(this.simReviewWeight()),
        reopen_weight: Number(this.simReopenWeight()),
        reopen_penalty: Number(this.simReopenPenalty()),
      };
    }
    if (r.category === 'SIZING') {
      return {
        ...base,
        story_point: Number(this.simStoryPoint()),
        base_md: Number(this.simBaseMd()),
        focus_hours: Number(this.simFocusHours()),
        tolerance_mode: this.simToleranceMode(),
        tol_md: Number(this.simTolMd()),
        min_ratio: Number(this.simMinRatio()),
        max_ratio: Number(this.simMaxRatio()),
      };
    }
    if (r.category === 'PERSON_INDEX') {
      return {
        quality_weight: 0.15,
        spike_band_min: 15,
        spike_band_max: 40,
        ...base,
        dod_weight: Number(this.simDodWeight()) / 100,
        spike_weight: Number(this.simSpikeWeight()) / 100,
        quota_weight: Number(this.simQuotaWeight()) / 100,
        target_score: Number(this.simTargetScore()),
      };
    }
    return (r.params as Record<string, unknown>) ?? {};
  }

  protected runSimulation(): void {
    const r = this.currentSimRubric();
    if (!r) return;
    const newParams = this.buildSimulatedParams();
    const simRubric: RubricDefinition = {
      ...r,
      title: this.simTitle(),
      description: this.simDescription(),
      is_active: this.simIsActive(),
      params: newParams,
    };
    const activeMap = this.scorecard.activeRubrics();
    const simRubricsMap = { ...activeMap, [r.rubric_id]: simRubric };

    const people = this.scorecard.roster();
    const tickets = this.scorecard.tickets();

    let sumBefore = 0;
    let sumAfter = 0;
    let inc = 0;
    let dec = 0;
    let unc = 0;
    const gb = { a: 0, b: 0, c: 0, d: 0 };
    const ga = { a: 0, b: 0, c: 0, d: 0 };

    const countGrade = (score: number, g: { a: number; b: number; c: number; d: number }) => {
      if (score >= 85) g.a++;
      else if (score >= 70) g.b++;
      else if (score >= 55) g.c++;
      else g.d++;
    };

    // ใช้น้ำหนักดัชนีที่บันทึกไว้จริง (โควตา & น้ำหนัก) ไม่ใช่ค่าเริ่มต้น
    const weights = trackWeights();
    for (const p of people) {
      const leaves = this.scorecard.leaves();
      const before = scorePerson(p, tickets, weights, { rubrics: activeMap, leaves }).developmentIndex;
      const after = scorePerson(p, tickets, weights, { rubrics: simRubricsMap, leaves }).developmentIndex;
      sumBefore += before;
      sumAfter += after;
      countGrade(before, gb);
      countGrade(after, ga);
      const diff = Math.round((after - before) * 10) / 10;
      if (diff > 0.1) inc++;
      else if (diff < -0.1) dec++;
      else unc++;
    }

    const n = Math.max(1, people.length);
    this.simAvgBefore.set(Math.round((sumBefore / n) * 10) / 10);
    this.simAvgAfter.set(Math.round((sumAfter / n) * 10) / 10);
    this.simIncreased.set(inc);
    this.simDecreased.set(dec);
    this.simUnchanged.set(unc);
    this.simGradeBefore.set(gb);
    this.simGradeAfter.set(ga);
  }

  protected async commitSimulatedRubric(): Promise<void> {
    const r = this.currentSimRubric();
    if (!r || this.simSaving()) return;
    this.simSaving.set(true);
    try {
      const newParams = this.buildSimulatedParams();
      if (r.category === 'TICKET_SCORE') {
        const weightError = validateTicketScoringParams(newParams);
        if (weightError) {
          this.notice.error(weightError, 'น้ำหนักคะแนนไม่ถูกต้อง');
          return;
        }
      }
      const patch: Partial<RubricDefinition> = {
        title: this.simTitle(),
        description: this.simDescription(),
        is_active: this.simIsActive(),
        params: newParams,
      };
      const res = await this.api.updateRubric(r.rubric_id, { ...patch, reason: 'บันทึกจากการจำลองผลคะแนน (Dry-Run)' });
      if (this.reportSave(res, r.rubric_id, this.simTitle())) {
        await this.loadRubrics();
        this.simDialogOpen.set(false);
      }
    } catch (err: any) {
      this.notice.error(err?.message || 'เกิดข้อผิดพลาดในการบันทึกเกณฑ์');
    } finally {
      this.simSaving.set(false);
    }
  }

  private transformRows(list: RubricDefinition[]): RubricGridRow[] {
    return list.map((r) => ({
      rubric_id: r.rubric_id,
      category: r.category,
      applicable_track: r.applicable_track ?? 'ALL',
      title: r.title,
      description: r.description,
      paramsSummary: this.formatParamsSummary(r.category, r.params),
      is_active: r.is_active,
      version: r.version || 'v2026.4',
    }));
  }

  private formatParamsSummary(category: string, params: any): string {
    if (!params) return '-';
    if (category === 'SIZING') {
      const sp = params.story_point ?? '-';
      const md = params.base_md ?? '-';
      const tol = params.tolerance_mode === 'ABSOLUTE' ? `±${params.tol_md ?? 0.5} MD` : `[${params.min_ratio ?? 0.8}, ${params.max_ratio ?? 1.5}]`;
      const exampleCount = Array.isArray(params.examples) ? params.examples.length : 0;
      return `SP: ${sp} | Base: ${md} MD | Tol: ${tol}${exampleCount ? ` | ตัวอย่าง ${exampleCount} ใบ` : ''}`;
    }
    if (category === 'TICKET_SCORE') {
      return `OnTime: ${params.ontime_weight}% | Acc: ${params.accuracy_weight}% | Review: ${params.review_weight}% | Reopen: ${params.reopen_weight}%`;
    }
    if (category === 'PERSON_INDEX') {
      const qualityPct = Math.round((params.quality_weight ?? 0.15) * 100);
      return `หลักฐานส่งมอบ ${Math.round(params.dod_weight * 100)}% · งานทดลอง ${Math.round(params.spike_weight * 100)}% · ผลลัพธ์ ${Math.round(params.quota_weight * 100)}% · รีวิว ${qualityPct}% · เป้า ${params.target_score} · อ่านอย่างเดียว (แก้ที่โควตาและน้ำหนัก)`;
    }
    return '-';
  }

  protected async onActionComplete(args: any): Promise<void> {
    if (args.requestType === 'save') {
      // แก้ในตารางได้เฉพาะชื่อ/สายงาน/เปิดใช้งาน — พารามิเตอร์แก้ผ่านฟอร์ม「ตั้งเกณฑ์」เท่านั้น
      const row = args.data as RubricGridRow;
      try {
        const patch: Partial<RubricDefinition> = {
          title: row.title,
          description: row.description,
          is_active: row.is_active,
          applicable_track: row.applicable_track,
        };
        const res = await this.api.updateRubric(row.rubric_id, { ...patch, reason: 'แก้ไขในตารางเกณฑ์' });
        if (this.reportSave(res, row.rubric_id, row.title)) {
          await this.loadRubrics();
        }
      } catch (err: any) {
        this.notice.error(`เกิดข้อผิดพลาดในการบันทึก: ${err.message || String(err)}`);
      }
    }
  }
}
