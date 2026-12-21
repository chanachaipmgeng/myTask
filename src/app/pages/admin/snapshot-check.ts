import { pageCrumb, pageName } from '../../core/page-name';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { preflightShortValue, snapshotPeriodOptions } from '../../../../shared/domain/kpi-snapshot';
import { todayInBangkok } from '../../../../shared/domain/workflow';
import { publicHolidays } from '../../../../shared/domain/work-calendar';
import { ApiClient } from '../../core/api-client';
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
  /** A failed gate (or a pending score review) blocks the freeze; a warning still allows it. */
  protected readonly isBlocked = computed(() => this.report().readiness === 'blocked');

  /** HR leave-sync health for gate 4; null until loaded (the gate then only checks people). */
  private readonly leaveSync = signal<{
    lastSyncAt: string | null;
    sourceCount: number;
    lastStatus: 'ok' | 'error' | null;
    unmappedPeople?: number;
    hrEmployeeCodes?: number;
  } | null>(null);

  protected readonly report = computed(() => {
    const period = this.period();
    const sync = this.leaveSync();
    const year = period.key.slice(0, 4);
    const holidaysInYear = [...publicHolidays()].filter((day) => day.startsWith(year)).length;
    return this.scorecard.preflightReportFor(
      { type: period.type, key: period.key },
      sync ? { ...sync, holidaysInYear } : undefined,
    );
  });

  constructor() {
    void this.api
      ?.getLeaveSyncStatus()
      .then((res) => this.leaveSync.set(res))
      .catch(() => undefined);
  }

  protected setPeriod(key: string): void {
    const next = this.periodOptions.find((o) => o.key === key);
    if (!next || next.key === this.period().key) return;
    this.period.set(next);
    // A new period means a new set of tickets — ask for the check again.
    this.isConfirmed.set(false);
  }
  protected readonly readinessScore = computed(() => this.report().overallReadinessScore);
  /** «ผ่าน 3/4 ด่าน» — a WARN gate is not counted as passed, so 75% never reads as "all clear". */
  protected readonly gatesPassedLabel = computed(() => {
    const report = this.report();
    return `ผ่าน ${report.passCount}/${report.checks.length} ด่าน`;
  });
  protected readonly readinessView = computed(() => {
    const report = this.report();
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
    this.report().checks.map((item) => {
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
    const all = this.report().previewDiffs;
    if (!this.workspace.hasActiveFilter()) return all;
    const allowedIds = new Set(this.workspace.applyToPeople(this.scorecard.people()).map((p) => p.id));
    return all.filter((row) => allowedIds.has(row.personId));
  });

  /** Why gate 4 warns, in full: it is otherwise only in the badge tooltip. */
  protected readonly leaveGateHint = computed(() => {
    const gate = this.report().checks.find((c) => c.stage === 4);
    return gate && gate.status !== 'PASS' ? gate.summary : null;
  });

  /** ใบปิดในงวดที่เลือกที่ยังไม่มี Actual MD — แช่แข็งแล้วด้านความแม่นจะว่าง */
  protected readonly closedWithoutActual = computed(
    () => this.report().period?.closedWithoutMdCount ?? 0,
  );

  protected readonly freezeImpactHint = computed(() => {
    const missing = this.closedWithoutActual();
    if (missing <= 0) {
      return `ใบปิดในงวด ${this.periodKey()} มี Actual MD ครบ — ดัชนีด้านความแม่นคำนวณได้`;
    }
    return `ใบปิดในงวด ${this.periodKey()} จำนวน ${missing.toLocaleString('th-TH')} ใบยังไม่ลงเวลา (Actual MD = 0) — ถ้าล็อกคะแนนงวดนี้ ดัชนีด้านความแม่นของรอบนั้นจะว่างหรือเป็น 0`;
  });

  /** เกตเบาๆ: mapping CF / ความครบของ estimate·due — ไม่บล็อก freeze */
  protected readonly syncHygieneHints = computed(() => {
    const tickets = this.scorecard.tickets();
    const hints: string[] = [];
    if (!tickets.length) {
      hints.push('ยังไม่มีใบงานในระบบ — ตรวจการซิงก์ myProject / bootstrap');
      return hints;
    }
    const missingEstimate = tickets.filter((t) => !(t.estimateMd > 0)).length;
    const missingDue = tickets.filter((t) => !t.dueOn && !t.firstDueOn).length;
    const missingTrackCfProxy = tickets.filter((t) => {
      const tr = String(t.track ?? '');
      return !tr || tr === 'Implement';
    }).length;
    const estPct = Math.round((missingEstimate / tickets.length) * 100);
    const duePct = Math.round((missingDue / tickets.length) * 100);
    const impPct = Math.round((missingTrackCfProxy / tickets.length) * 100);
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

  protected async freezeSnapshot(): Promise<void> {
    if (this.isBlocked()) {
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
        const result = await this.api.captureKpiSnapshot(periodType, periodKey);
        if (!result.ok) {
          this.notice.error(result.message ?? 'ล็อกคะแนนรอบไม่สำเร็จ');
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
