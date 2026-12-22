import { pageCrumb, pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { periodHasEnded, preflightShortValue, snapshotPeriodOptions } from '../../../../shared/domain/kpi-snapshot';
import { displayDateTime } from '../../../../shared/domain/date-display';
import { todayInBangkok } from '../../../../shared/domain/workflow';
import { canReplaceLockedKpi } from '../../core/admin-settings';
import { ApiClient } from '../../core/api-client';
import type { PreflightReport } from '../../../../shared/domain/multi-team';
import type { SyncHygieneStats } from '../../../../shared/domain/sync-hygiene';
import { ScorecardService } from '../../core/scorecard.service';
import { ShellNotice } from '../../core/shell-notice';
import { ThemeService } from '../../core/theme.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  FormFieldComponent,
  KpiStatCardComponent,
  PageHeadComponent,
  PageWorkspaceComponent,
  PersonAvatarComponent,
  RelockDialogComponent,
  SectionCardComponent,
  StatusBadgeComponent,
} from '../../shared/ui';
import { SfMessageComponent } from '../../shared/sf/sf-message/sf-message';
import { SfCheckboxComponent } from '../../shared/sf/sf-checkbox/sf-checkbox';
import { SfDropdownComponent } from '../../shared/sf/sf-dropdown/sf-dropdown';
import {
  SfGridColumn,
  SfGridComponent,
  SfGridOptions,
  listGridOptions,
} from '../../shared/sf/sf-grid/sf-grid';

type KpiPreflight = PreflightReport & { hygiene: SyncHygieneStats };
type PeriodLock = { capturedAt: string; capturedBy: string | null };

@Component({
  selector: 'app-snapshot-check',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SfButtonComponent,
    RouterLink,
    PageHeadComponent,
    PageWorkspaceComponent,
    PersonAvatarComponent,
    SectionCardComponent,
    StatusBadgeComponent,
    KpiStatCardComponent,
    SfGridComponent,
    SfCheckboxComponent,
    SfDropdownComponent,
    FormFieldComponent,
    SfMessageComponent,
    RelockDialogComponent,
  ],
  templateUrl: './snapshot-check.html',
})
export class SnapshotCheckPage {
  protected readonly pageName = pageName;
  protected readonly pageCrumb = pageCrumb;
  protected readonly gridColumns: SfGridColumn[] = [
    { field: 'nickname', headerText: 'พนักงาน', width: 160, cellType: 'person', personIdField: 'personId' },
    { field: 'trackLabel', headerText: 'สายงาน', width: 125, cellType: 'badge' },
    { field: 'previousIndex', headerText: 'ดัชนีงวดก่อน', width: 115, textAlign: 'Right', cellType: 'metric', format: 'N1' },
    { field: 'currentIndex', headerText: 'ดัชนีงวดนี้', width: 125, textAlign: 'Right', cellType: 'progress', format: 'N1' },
    { field: 'diff', headerText: 'ส่วนต่าง', width: 105, textAlign: 'Right', cellType: 'delta', format: 'N1' },
    { field: 'statusLabel', headerText: 'สถานะเทียบเป้า', width: 132, textAlign: 'Center', cellType: 'badge' },
  ];

  protected readonly gridOptions: SfGridOptions = listGridOptions({
    id: 'snapshot-preview-diff-grid-v4',
    excelExport: true,
    csvExport: true,
    exportFileName: 'snapshot-preview-diff',
  });
  protected readonly scorecard = inject(ScorecardService);
  protected readonly theme = inject(ThemeService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly router = inject(Router);
  private readonly notice = inject(ShellNotice);
  private readonly api = inject(ApiClient, { optional: true });

  /** Current month, the 6 before it, then the current and previous quarter. */
  protected readonly periodOptions = snapshotPeriodOptions(todayInBangkok());
  protected readonly periodItems = this.periodOptions.map((o) => ({ text: o.label, value: o.key }));
  /** The selected period — the checklist and the freeze both use it. Defaults to the current month. */
  protected readonly period = signal(this.periodOptions[0]);
  protected readonly periodKey = computed(() => this.period().key);
  protected readonly periodLabel = computed(() => this.period().label);
  protected readonly isConfirmed = signal(false);
  protected readonly isFreezing = signal(false);

  /**
   * The checklist comes from the server, over the same tickets a freeze stores. The browser holds
   * only part of the closed tickets, so a checklist computed here would not match.
   */
  private readonly loaded = signal<{ key: string; report: KpiPreflight; locked: PeriodLock | null } | null>(null);
  protected readonly loadFailed = signal(false);
  private loadSeq = 0;
  /** The checklist of the selected period; null while it is loading or failed to load. */
  protected readonly report = computed(() => {
    const loaded = this.loaded();
    return loaded?.key === this.periodKey() ? loaded.report : null;
  });
  protected readonly canReplaceLocked = canReplaceLockedKpi;
  private readonly relockDialog = viewChild(RelockDialogComponent);
  /** Set when the selected period already has stored scores: locking again never overwrites them. */
  protected readonly lockedHint = computed(() => {
    const loaded = this.loaded();
    const lock = loaded?.key === this.periodKey() ? loaded.locked : null;
    if (!lock) return null;
    const by = lock.capturedBy
      ? `โดย ${this.scorecard.people().find((p) => p.id === lock.capturedBy)?.nickname ?? lock.capturedBy}`
      : 'โดยงานอัตโนมัติประจำเดือน';
    return `งวดนี้ล็อกคะแนนไว้แล้วเมื่อ ${displayDateTime(lock.capturedAt)} ${by} · ${
      this.canReplaceLocked() ? 'แทนที่ได้เมื่อระบุเหตุผล' : 'เฉพาะผู้ดูแลระบบที่แทนที่ได้'
    }`;
  });
  /** Locking before the period ends leaves out later tickets, and the monthly job skips locked periods. */
  protected readonly endsLater = computed(
    () => !this.lockedHint() && !periodHasEnded(this.period().type, this.periodKey(), todayInBangkok()),
  );
  protected readonly isLoading = computed(() => !this.report() && !this.loadFailed());
  /** Ready to freeze: checked on the server with no failed gate and no pending score review. */
  protected readonly canFreeze = computed(() => {
    const report = this.report();
    return !!report && report.readiness !== 'blocked';
  });
  protected readonly isBlocked = computed(() => this.report()?.readiness === 'blocked');

  constructor() {
    effect(() => {
      if (!this.scorecard.apiReady()) return;
      this.period();
      untracked(() => void this.loadReport());
    });
  }

  protected async loadReport(): Promise<void> {
    const { type, key } = this.period();
    const seq = ++this.loadSeq;
    this.loadFailed.set(false);
    this.loaded.set(null);
    try {
      if (!this.api) throw new Error('no api');
      const res = await this.api.getKpiPreflight(type, key);
      if (seq === this.loadSeq) this.loaded.set({ key, report: res.report, locked: res.locked });
    } catch (err) {
      if (seq !== this.loadSeq) return;
      console.warn('freeze checklist unavailable', err);
      this.loadFailed.set(true);
    }
  }

  protected setPeriod(key: string): void {
    const next = this.periodOptions.find((o) => o.key === key);
    if (!next || next.key === this.period().key) return;
    this.period.set(next);
    // A new period means a new set of tickets — ask for the check again.
    this.isConfirmed.set(false);
  }
  protected readonly readinessScore = computed(() => this.report()?.overallReadinessScore ?? 0);
  /** «ผ่าน 3/4 ด่าน» — a WARN gate is not counted as passed, so 75% never reads as "all clear". */
  protected readonly gatesPassedLabel = computed(() => {
    const report = this.report();
    if (!report) return this.isLoading() ? 'กำลังตรวจ…' : 'ตรวจไม่สำเร็จ';
    return `ผ่าน ${report.passCount}/${report.checks.length} ด่าน`;
  });
  protected readonly readinessView = computed(() => {
    const report = this.report();
    if (!report) {
      return {
        badge: this.isLoading() ? 'กำลังตรวจ' : 'ตรวจไม่สำเร็จ',
        tone: 'secondary' as const,
        accent: 'default' as const,
        hint: this.isLoading() ? 'กำลังตรวจใบงานทั้งงวดบนเซิร์ฟเวอร์' : 'โหลดผลตรวจไม่สำเร็จ จึงยังล็อกคะแนนไม่ได้',
      };
    }
    if (report.readiness === 'ready') {
      return {
        badge: 'พร้อม',
        tone: 'success' as const,
        accent: 'teal' as const,
        hint: 'ผ่านครบทุกด่าน ล็อกคะแนนได้',
      };
    }
    if (report.readiness === 'review') {
      return {
        badge: `เตือน ${report.warnCount} ด่าน`,
        tone: 'warning' as const,
        accent: 'warning' as const,
        hint: 'ล็อกคะแนนได้ แต่ควรแก้ด่านที่เตือนก่อน — ไม่เช่นนั้นคะแนนงวดนี้จะถูกล็อกพร้อมข้อมูลที่ขาด',
      };
    }
    return {
      badge: 'รอแก้',
      tone: 'danger' as const,
      accent: 'danger' as const,
      hint: 'มีด่านไม่ผ่านหรือคำขอทบทวนคะแนนค้าง — แก้ก่อนล็อกคะแนน',
    };
  });
  private static readonly STAGE_SHORT_NAMES: Record<number, string> = {
    1: 'ซิงก์ myProject',
    2: 'ข้อพิพาท & เลื่อนวัน',
    3: 'ลงเวลา Actual MD',
    4: 'ตรวจสอบวันลา & โควตา',
  };

  protected readonly checks = computed(() =>
    (this.report()?.checks ?? []).map((item) => {
      // Gate 4 lists several kinds of issue, so a bare count would not say what it counts.
      const shortValue =
        item.stage === 4 && item.status !== 'PASS'
          ? item.status === 'FAIL'
            ? 'ไม่ผ่าน'
            : 'ต้องตรวจ'
          : preflightShortValue(item.status, item.summary);
      const conciseName = SnapshotCheckPage.STAGE_SHORT_NAMES[item.stage] ?? item.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
      return {
        ...item,
        shortTitle: `ด่านที่ ${item.stage} · ${conciseName}`,
        shortValue,
        fullHint: `${item.summary} — ${item.detail}`,
      };
    }),
  );
  protected readonly previewDiffs = computed(() => {
    const all = this.report()?.previewDiffs ?? [];
    if (!this.workspace.hasActiveFilter()) return all;
    const allowedIds = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
    return all.filter((row) => allowedIds.has(row.personId));
  });

  /** Why gate 4 warns, in full: it is otherwise only in the badge tooltip. */
  protected readonly leaveGateHint = computed(() => {
    const gate = this.report()?.checks.find((c) => c.stage === 4);
    return gate && gate.status !== 'PASS' ? gate.summary : null;
  });

  /** ใบปิดในงวดที่เลือกที่ยังไม่มี Actual MD — แช่แข็งแล้วด้านความแม่นจะว่าง */
  protected readonly closedWithoutActual = computed(
    () => this.report()?.period?.closedWithoutMdCount ?? 0,
  );

  protected readonly freezeImpactHint = computed(() => {
    if (!this.report()) return '';
    const missing = this.closedWithoutActual();
    if (missing <= 0) {
      return `ใบปิดในงวด ${this.periodKey()} มี Actual MD ครบ — ดัชนีด้านความแม่นคำนวณได้`;
    }
    return `ใบปิดในงวด ${this.periodKey()} จำนวน ${missing.toLocaleString('th-TH')} ใบยังไม่ลงเวลา (Actual MD = 0) — ถ้าล็อกคะแนนงวดนี้ ดัชนีด้านความแม่นของรอบนั้นจะว่างหรือเป็น 0`;
  });

  /** เกตเบาๆ: mapping CF / ความครบของ estimate·due — ไม่บล็อก freeze */
  protected readonly syncHygieneHints = computed(() => {
    const hygiene = this.report()?.hygiene;
    const hints: string[] = [];
    if (!hygiene) return hints;
    if (!hygiene.total) {
      hints.push('ยังไม่มีใบงานในระบบ — ตรวจการซิงก์ myProject / bootstrap');
      return hints;
    }
    const estPct = Math.round((hygiene.missingEstimate / hygiene.total) * 100);
    const duePct = Math.round((hygiene.missingDue / hygiene.total) * 100);
    const impPct = Math.round((hygiene.missingTrack / hygiene.total) * 100);
    if (estPct >= 40) {
      hints.push(`ใบงานไม่มี estimate MD สูง (~${estPct}%) — ตรวจ CF Size / ชั่วโมงใน myProject`);
    }
    if (duePct >= 40) {
      hints.push(`ใบงานไม่มี due/firstDue สูง (~${duePct}%) — ตรวจ Due Date / Auto-SLA / CF วันที่`);
    }
    if (impPct >= 85) {
      hints.push(
        `ใบงานส่วนใหญ่เป็นสาย Implement (~${impPct}%) — ตรวจ mapping CF track / projectTrack บน /integrations`,
      );
    }
    if (!hints.length) {
      hints.push('ความพร้อมข้อมูลซิงก์อยู่ในเกณฑ์ดี (ประมาณการ / วันส่ง / สายงานไม่พบจุดผิดปกติชัด)');
    }
    return hints;
  });

  protected requestFreeze(): void {
    if (this.lockedHint()) this.relockDialog()?.open();
    else void this.freezeSnapshot();
  }

  protected async freezeSnapshot(replaceReason?: string): Promise<void> {
    if (!this.canFreeze()) {
      this.notice.warning('ยังล็อกคะแนนไม่ได้ — มีด่านไม่ผ่านหรือคำขอทบทวนคะแนนค้าง แก้ให้ผ่านก่อน');
      return;
    }
    if (!this.isConfirmed()) {
      this.notice.warning('กรุณาทำเครื่องหมายยืนยันว่าได้ตรวจสอบข้อมูลครบถ้วนแล้ว');
      return;
    }
    this.isFreezing.set(true);
    const { key: periodKey, type: periodType } = this.period();
    try {
      if (this.scorecard.usingApi() && this.api) {
        const result = await this.api.captureKpiSnapshot(periodType, periodKey, replaceReason);
        if (!result.ok) {
          this.notice.error(result.message ?? 'ล็อกคะแนนรอบไม่สำเร็จ');
          if (result.locked) void this.loadReport();
          return;
        }
        this.notice.success(`บันทึกและล็อกคะแนน KPI งวด ${periodKey} แล้ว ${result.count ?? 0} คน`);
      } else {
        this.notice.error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ยังไม่ได้ล็อกคะแนน');
        return;
      }
      void this.router.navigate(['/team']);
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ล็อกคะแนนรอบไม่สำเร็จ');
    } finally {
      this.isFreezing.set(false);
    }
  }

  protected cancel(): void {
    void this.router.navigate(['/team']);
  }
}
