import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SfButtonComponent } from '../../shared/sf/sf-button/sf-button';
import { AccessLogEntryDto, ApiClient } from '../../core/api-client';
import { FeedbackLauncher } from '../../core/feedback-launcher';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ShellNotice } from '../../core/shell-notice';
import { todayInBangkok } from '../../core/workflow';
import { SfGridColumn, SfGridComponent, SfGridOptions, listGridOptions } from '../../shared/sf/sf-grid/sf-grid';
import { KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent, StatusBadgeComponent } from '../../shared/ui';
import { saveJson } from '../../shared/util/download';

interface AccessRow {
  at: string;
  actorName: string;
  source: string;
  scope: string;
}

const SOURCE_LABELS: Record<string, string> = {
  'scores/tickets': 'ตารางคะแนนรายใบ',
  'scores/totals': 'ตารางคะแนนทีม',
  'scores/people': 'ดัชนีคะแนนรายคน',
  'scores/history': 'ประวัติคะแนนใบงาน',
  'kpi-snapshots': 'คะแนนที่ล็อกรายเดือน/ไตรมาส',
};

/** Days → Thai years/months/days (1825 → "5 ปี", 400 → "1 ปี 1 เดือน 5 วัน"); 0 means no purge. */
export function thaiRetentionLabel(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return 'ไม่ลบอัตโนมัติ';
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  const rest = (days % 365) % 30;
  const parts = [years ? `${years} ปี` : '', months ? `${months} เดือน` : '', rest ? `${rest} วัน` : ''];
  return parts.filter(Boolean).join(' ');
}

/** PDPA self-service: who viewed my scores, and a copy of everything the system holds about me. */
@Component({
  selector: 'app-my-privacy',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SfButtonComponent, KpiStatCardComponent, PageHeadComponent, PageWorkspaceComponent, SectionCardComponent, SfGridComponent, StatusBadgeComponent],
  templateUrl: './my-privacy.html',
})
export class MyPrivacyPage {
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);
  private readonly feedback = inject(FeedbackLauncher);
  protected readonly scorecard = inject(ScorecardService);
  protected readonly session = currentSession;

  protected readonly loading = signal(false);
  protected readonly exporting = signal(false);
  protected readonly loadError = signal<string | null>(null);
  private readonly entries = signal<AccessLogEntryDto[]>([]);
  /** Score-history retention from the server config; null until loaded (or when offline). */
  private readonly retentionDays = signal<number | null>(null);
  /** e.g. "5 ปี"; falls back to the company policy text when the server value is unavailable. */
  protected readonly retentionLabel = computed(() => {
    const days = this.retentionDays();
    return days === null ? '5 ปี' : thaiRetentionLabel(days);
  });
  protected readonly retentionFromServer = computed(() => this.retentionDays() !== null);
  protected readonly retentionAutoPurge = computed(() => (this.retentionDays() ?? 1) > 0);

  protected readonly rows = computed<AccessRow[]>(() =>
    this.entries().map((e) => {
      const detail = (e.detail ?? {}) as Record<string, unknown>;
      const source = typeof detail['source'] === 'string' ? detail['source'] : '';
      const people = typeof detail['people'] === 'number' ? detail['people'] : null;
      return {
        at: e.at ?? '',
        actorName: e.action === 'privacy.export' ? `${e.actorName} (ส่งออกข้อมูล)` : e.actorName,
        source: SOURCE_LABELS[source] ?? (e.action === 'privacy.export' ? 'ส่งออกข้อมูลส่วนตัว' : source || '—'),
        scope: people !== null ? `ดูพร้อมกัน ${people} คน` : 'เฉพาะของคุณ',
      };
    }),
  );

  protected readonly viewerCount = computed(() => new Set(this.entries().map((e) => e.actorId)).size);

  protected readonly columns: SfGridColumn[] = [
    { field: 'at', headerText: 'เวลา', width: 170, cellType: 'datetime' },
    { field: 'actorName', headerText: 'ผู้เปิดดู', width: 200, cellType: 'person' },
    { field: 'source', headerText: 'หน้าจอ / ข้อมูล', width: 220 },
    { field: 'scope', headerText: 'ขอบเขต', width: 160 },
  ];
  protected readonly gridOptions: SfGridOptions = listGridOptions({ id: 'my-privacy-access-grid', height: '320' });

  constructor() {
    void this.load();
    void this.loadRetention();
  }

  private async loadRetention(): Promise<void> {
    if (!this.scorecard.usingApi()) return;
    try {
      const res = await this.api.getRetentionPolicy();
      if (typeof res.retentionDays === 'number' && Number.isFinite(res.retentionDays)) {
        this.retentionDays.set(res.retentionDays);
      }
    } catch {
      /* keep the policy fallback text */
    }
  }

  protected async load(): Promise<void> {
    if (!this.scorecard.usingApi()) {
      this.loadError.set('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ จึงยังโหลดบันทึกการเข้าถึงไม่ได้');
      return;
    }
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const res = await this.api.getAccessLog();
      this.entries.set(res.entries ?? []);
    } catch (err) {
      this.loadError.set(err instanceof Error ? err.message : 'โหลดบันทึกการเข้าถึงไม่สำเร็จ');
    } finally {
      this.loading.set(false);
    }
  }

  /** Opens the shell feedback dialog so the request reaches the admins' feedback inbox. */
  protected requestChange(): void {
    if (this.feedback.open('/me/privacy')) {
      this.notice.info('ระบุว่าข้อมูลใดที่ต้องการแก้ไขหรือลบ และเหตุผล แล้วกดส่ง', 'ขอแก้ไข/ลบข้อมูล');
    } else {
      this.notice.warning('เปิดหน้าต่างส่งคำขอไม่ได้ กรุณาติดต่อผู้ดูแลระบบหรือ DPO โดยตรง', 'ขอแก้ไข/ลบข้อมูล');
    }
  }

  protected async exportMyData(): Promise<void> {
    this.exporting.set(true);
    try {
      const data = await this.api.exportMyData();
      const id = this.session()?.person.id ?? 'me';
      saveJson(data, `my-data-${id}-${todayInBangkok()}.json`);
      this.notice.success('ดาวน์โหลดข้อมูลของคุณแล้ว การส่งออกครั้งนี้ถูกบันทึกในประวัติด้านล่าง', 'ส่งออกข้อมูล');
      void this.load();
    } catch (err) {
      this.notice.error(err instanceof Error ? err.message : 'ส่งออกข้อมูลไม่สำเร็จ', 'ส่งออกข้อมูล');
    } finally {
      this.exporting.set(false);
    }
  }
}
