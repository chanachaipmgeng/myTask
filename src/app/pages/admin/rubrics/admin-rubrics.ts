import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { ApiClient } from '../../../core/api-client';
import { DEFAULT_RUBRICS, RubricDefinition } from '../../../core/rubrics';
import { ScorecardService } from '../../../core/scorecard.service';
import { ShellNotice } from '../../../core/shell-notice';
import { ThemeService } from '../../../core/theme.service';
import { PageHeadComponent } from '../../../shared/ui/page-head/page-head';
import { SectionCardComponent } from '../../../shared/ui/section-card/section-card';
import { FlashMessagesComponent } from '../../../shared/ui/flash-messages/flash-messages';
import { KpiStatCardComponent } from '../../../shared/kpi-stat-card/kpi-stat-card';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../../shared/sf/sf-grid/sf-grid';
import { SfDialogComponent } from '../../../shared/sf/sf-dialog/sf-dialog';
import { SfDropdownComponent } from '../../../shared/sf/sf-dropdown/sf-dropdown';
import { DEFAULT_TRACK_WEIGHTS, scorePerson } from '../../../core/scoring';

interface RubricGridRow {
  rubric_id: string;
  category: string;
  title: string;
  description: string;
  paramsSummary: string;
  paramsJson: string;
  is_active: boolean;
  version: string;
}

@Component({
  selector: 'app-admin-rubrics',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    ButtonModule,
    PageHeadComponent,
    KpiStatCardComponent,
    RouterLink,
    SectionCardComponent,
    FlashMessagesComponent,
    SfGridComponent,
    SfDialogComponent,
    SfDropdownComponent,
  ],
  templateUrl: './admin-rubrics.html',
})
export class AdminRubricsPage implements OnInit {
  private readonly api = inject(ApiClient);
  private readonly scorecard = inject(ScorecardService);
  private readonly notice = inject(ShellNotice);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly theme = inject(ThemeService);

  protected readonly rubrics = signal<RubricGridRow[]>([]);
  protected readonly rawRubrics = signal<RubricDefinition[]>([]);
  protected readonly loading = signal(true);
  protected readonly saveNotice = signal<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  // Dry-Run Simulator State
  protected readonly simDialogOpen = signal(false);
  protected readonly simSaving = signal(false);
  protected readonly selectedRubricId = signal<string>('RUB-TICKET-STANDARD');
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

  protected readonly rubricDropdownOptions = computed(() => {
    return this.rawRubrics().map((r) => ({
      value: r.rubric_id,
      text: `${r.rubric_id} - ${r.title} (${r.category})`,
    }));
  });

  protected readonly currentSimRubric = computed(() => {
    const id = this.selectedRubricId();
    return this.rawRubrics().find((r) => r.rubric_id === id) ?? DEFAULT_RUBRICS[id];
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.noticeTimer) clearTimeout(this.noticeTimer);
    });
  }

  protected readonly columns: SfGridColumn[] = [
    { field: 'rubric_id', headerText: 'รหัส Rubric', width: 125, isPrimaryKey: true, cellType: 'code' },
    { field: 'category', headerText: 'หมวดหมู่', width: 115, allowEditing: false, textAlign: 'Center', cellType: 'badge' },
    { field: 'title', headerText: 'ชื่อเกณฑ์', width: 180 },
    { field: 'paramsSummary', headerText: 'สรุปพารามิเตอร์คำนวณ', width: 210, allowEditing: false },
    { field: 'paramsJson', headerText: 'พารามิเตอร์ JSON (แก้ไขได้)', width: 210, cellType: 'code' },
    { field: 'is_active', headerText: 'เปิดใช้งาน', width: 95, displayAsCheckBox: true, type: 'boolean', textAlign: 'Center' },
    { field: 'version', headerText: 'เวอร์ชัน', width: 90, allowEditing: false, textAlign: 'Center', cellType: 'code' },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'admin-rubrics-grid',
    paging: true,
    pageSize: 20,
    allowTextWrap: true,
    excelExport: true,
    gridLines: 'Both',
    exportFileName: 'rubric-registry',
    editSettings: { allowEditing: true, mode: 'Normal', allowEditOnDblClick: true },
    extraToolbar: ['Edit', 'Update', 'Cancel'],
  });

  async ngOnInit(): Promise<void> {
    await this.loadRubrics();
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
    if (r.category === 'TICKET_SCORE') {
      return {
        ontime_weight: Number(this.simOnTimeWeight()),
        accuracy_weight: Number(this.simAccuracyWeight()),
        review_weight: Number(this.simReviewWeight()),
        reopen_weight: Number(this.simReopenWeight()),
        reopen_penalty: Number(this.simReopenPenalty()),
      };
    }
    if (r.category === 'SIZING') {
      return {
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
        dod_weight: Number(this.simDodWeight()) / 100,
        spike_weight: Number(this.simSpikeWeight()) / 100,
        quota_weight: Number(this.simQuotaWeight()) / 100,
        quality_weight: 0.15,
        target_score: Number(this.simTargetScore()),
        spike_band_min: 0.15,
        spike_band_max: 0.35,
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

    for (const p of people) {
      const before = scorePerson(p, tickets, DEFAULT_TRACK_WEIGHTS, { rubrics: activeMap }).developmentIndex;
      const after = scorePerson(p, tickets, DEFAULT_TRACK_WEIGHTS, { rubrics: simRubricsMap }).developmentIndex;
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
      const patch: Partial<RubricDefinition> = {
        title: this.simTitle(),
        description: this.simDescription(),
        is_active: this.simIsActive(),
        params: newParams,
      };
      const res = await this.api.updateRubric(r.rubric_id, patch);
      if (res.ok) {
        this.notice.success(`บันทึกเกณฑ์ ${r.rubric_id} (${this.simTitle()}) ลงระบบเรียบร้อยแล้ว`);
        await this.loadRubrics();
        this.simDialogOpen.set(false);
      } else {
        this.notice.error('บันทึกเกณฑ์ไม่สำเร็จ');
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
      title: r.title,
      description: r.description,
      paramsSummary: this.formatParamsSummary(r.category, r.params),
      paramsJson: JSON.stringify(r.params, null, 2),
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
      return `SP: ${sp} | Base: ${md} MD | Tol: ${tol}`;
    }
    if (category === 'TICKET_SCORE') {
      return `OnTime: ${params.ontime_weight}% | Acc: ${params.accuracy_weight}% | Review: ${params.review_weight}% | Reopen: ${params.reopen_weight}%`;
    }
    if (category === 'PERSON_INDEX') {
      return `DoD: ${params.dod_weight * 100}% | Spike: ${params.spike_weight * 100}% | Quota: ${params.quota_weight * 100}% | Target: ${params.target_score}`;
    }
    return JSON.stringify(params);
  }

  protected async onActionComplete(args: any): Promise<void> {
    if (args.requestType === 'save') {
      const row = args.data as RubricGridRow;
      let parsedParams: unknown;
      try {
        parsedParams = JSON.parse(row.paramsJson);
      } catch (parseErr: any) {
        const msg = `รูปแบบ JSON ของ ${row.rubric_id} ไม่ถูกต้อง (${parseErr?.message || 'Syntax Error'}) — ยกเลิกการบันทึกเพื่อป้องกันพารามิเตอร์สูญหาย`;
        this.saveNotice.set(msg);
        this.notice.error(msg, 'JSON ไม่ถูกต้อง');
        await this.loadRubrics();
        return;
      }
      if (!parsedParams || typeof parsedParams !== 'object' || Array.isArray(parsedParams)) {
        const msg = `พารามิเตอร์ JSON ของ ${row.rubric_id} ต้องเป็น JSON Object ({ ... }) เท่านั้น`;
        this.saveNotice.set(msg);
        this.notice.error(msg, 'JSON ไม่ถูกต้อง');
        await this.loadRubrics();
        return;
      }
      try {
        const patch: Partial<RubricDefinition> = {
          title: row.title,
          description: row.description,
          is_active: row.is_active,
          params: parsedParams as Record<string, unknown>,
        };
        const res = await this.api.updateRubric(row.rubric_id, patch);
        if (res.ok) {
          this.saveNotice.set(`บันทึกเกณฑ์ ${row.rubric_id} (${row.title}) เรียบร้อยแล้ว`);
          if (this.noticeTimer) clearTimeout(this.noticeTimer);
          this.noticeTimer = setTimeout(() => this.saveNotice.set(null), 4000);
          await this.loadRubrics();
        }
      } catch (err: any) {
        this.saveNotice.set(`เกิดข้อผิดพลาดในการบันทึก: ${err.message || String(err)}`);
      }
    }
  }
}
