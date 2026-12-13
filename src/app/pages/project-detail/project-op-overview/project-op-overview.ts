import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import type { ProjectOverviewResponse } from '../../../../../shared/domain/project-overview';
import { ApiClient } from '../../../core/api-client';
import { SectionCardComponent } from '../../../shared/ui/section-card/section-card';
import { StatusBadgeComponent } from '../../../shared/ui/status-badge/status-badge';
import type { BadgeTone } from '../../../shared/ui/badge';
import { formatDateOnly } from '../../../shared/ui/date-format';

const ATTR_LABEL_TH: Record<string, string> = {
  'Project Code': 'รหัสโปรเจกต์',
  'Project Owner Name': 'ชื่อเจ้าของโปรเจกต์',
  'Project Owner': 'เจ้าของโปรเจกต์',
  'Project Manager': 'ผู้จัดการโปรเจกต์',
  Status: 'สถานะ',
  Description: 'รายละเอียด',
  Country: 'ประเทศ',
  'Sales Status': 'สถานะการขาย',
  'Markets/Industry': 'ตลาด / อุตสาหกรรม',
  Complexity: 'ความซับซ้อน',
  'Project Sizing': 'ขนาดโปรเจกต์',
  'Number of Employee': 'จำนวนพนักงาน',
  'Purchased Products': 'ผลิตภัณฑ์ที่ซื้อ',
  'Service Type': 'ประเภทบริการ',
  'Notes :': 'หมายเหตุ',
  Notes: 'หมายเหตุ',
};
import { ProjectOpEditorComponent } from './project-op-editor';

const VERSION_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  open: { label: 'เปิดอยู่', tone: 'primary' },
  locked: { label: 'ล็อก', tone: 'warning' },
  closed: { label: 'ปิดแล้ว', tone: 'secondary' },
};

/** "ภาพรวมจาก myProject" card on the project page: read live from myProject, read-only. */
@Component({
  selector: 'app-project-op-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SectionCardComponent, StatusBadgeComponent, SfButtonComponent, ProjectOpEditorComponent],
  templateUrl: './project-op-overview.html',
  styleUrl: './project-op-overview.scss',
})
export class ProjectOpOverviewComponent {
  readonly projectId = input.required<string | number>();

  private readonly api = inject(ApiClient);

  protected readonly loading = signal(true);
  protected readonly res = signal<ProjectOverviewResponse | null>(null);
  protected readonly descOpen = signal(false);
  protected readonly statusOpen = signal(false);
  protected readonly editing = signal(false);

  protected readonly shortAttributes = computed(() =>
    (this.res()?.attributes ?? [])
      .filter((a) => a.kind !== 'markdown')
      .map((a) => ({ ...a, label: ATTR_LABEL_TH[a.label] ?? a.label })),
  );
  protected readonly longAttributes = computed(() =>
    (this.res()?.attributes ?? [])
      .filter((a) => a.kind === 'markdown')
      .map((a) => ({ ...a, label: ATTR_LABEL_TH[a.label] ?? a.label })),
  );

  constructor() {
    effect(() => {
      const id = this.projectId();
      untracked(() => void this.load(id));
    });
  }

  protected async load(id: string | number = this.projectId()): Promise<void> {
    this.loading.set(true);
    try {
      this.res.set(await this.api.getProjectOpOverview(id));
    } catch (error) {
      this.res.set({ ok: false, message: error instanceof Error ? error.message : 'โหลดไม่สำเร็จ' });
    } finally {
      this.loading.set(false);
    }
  }

  protected async onSaved(): Promise<void> {
    this.editing.set(false);
    await this.load();
  }

  protected versionStatus(status: string): { label: string; tone: BadgeTone } {
    return VERSION_STATUS[status] ?? { label: status || '—', tone: 'secondary' };
  }

  protected tone(raw: string | undefined): BadgeTone {
    return (raw as BadgeTone) || 'secondary';
  }

  protected dateLabel(iso: string | null | undefined): string {
    if (!iso) return '—';
    return formatDateOnly(iso);
  }

  protected phaseDates(v: { startDate: string | null; endDate: string | null }): string {
    if (!v.startDate && !v.endDate) return 'ยังไม่กำหนดวัน';
    return `${this.dateLabel(v.startDate)} – ${this.dateLabel(v.endDate)}`;
  }
}
