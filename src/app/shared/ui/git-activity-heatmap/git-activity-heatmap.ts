import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import {
  GitActivityHeatmapPayload,
  buildGitActivityHeatmap,
} from '../../../../../shared/domain/gitlab-activity';
import { effectiveRole } from '../../../core/admin-settings';
import { ApiClient, ApiError } from '../../../core/api-client';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { SfHeatmapComponent, SfHeatmapOptions } from '../../sf/sf-heatmap/sf-heatmap';
import { SectionCardComponent } from '../section-card/section-card';

const EMPTY_MESSAGE = 'ยังไม่มีข้อมูลกิจกรรม Git จาก mygitplus';

@Component({
  selector: 'app-git-activity-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SectionCardComponent, SfHeatmapComponent],
  templateUrl: './git-activity-heatmap.html',
})
export class GitActivityHeatmapComponent {
  private readonly api = inject(ApiClient);
  private readonly workspace = inject(WorkspaceFilter);

  /** `self` = คนที่ล็อกอิน · `team` = ทีมในขอบเขตที่มองเห็น */
  readonly scope = input<'self' | 'team'>('self');
  /** แสดงเป็นแถบกะทัดรัด 1 บรรทัดเมื่อไม่มีข้อมูล (เหมาะกับหน้า Bento) */
  readonly compactWhenEmpty = input<boolean>(false);

  protected readonly loading = signal(true);
  protected readonly payload = signal<GitActivityHeatmapPayload | null>(null);
  protected readonly emptyMessage = signal(EMPTY_MESSAGE);

  protected readonly title = computed(() =>
    this.scope() === 'team' ? 'กิจกรรม Git ของทีม' : 'กิจกรรม Git ของฉัน',
  );

  protected readonly chart = computed(() => {
    const payload = this.payload();
    if (!payload?.configured) return null;
    const model = buildGitActivityHeatmap({ scope: payload.scope, series: payload.series });
    if (model.total <= 0 || model.cells.length === 0) return null;
    return model;
  });

  protected readonly badge = computed(() => {
    const total = this.chart()?.total ?? 0;
    return total > 0 ? `${total.toLocaleString('th-TH')} กิจกรรม` : '';
  });

  protected readonly subtitle = computed(() => {
    const base = 'เหตุการณ์ Push, MR และคอมเมนต์จาก mygitplus · 12 สัปดาห์ · ไม่ได้ใช้คิดคะแนน';
    const payload = this.payload();
    if (!payload || !this.chart()) return base;
    const notes: string[] = [];
    if (this.scope() === 'team' && payload.unboundCount > 0) {
      notes.push(`ยังไม่ผูก username ${payload.unboundCount.toLocaleString('th-TH')} คน`);
    }
    if (payload.truncated && payload.matchedCount > payload.shownCount) {
      notes.push(
        `แสดง ${payload.shownCount.toLocaleString('th-TH')} จาก ${payload.matchedCount.toLocaleString('th-TH')} คน`,
      );
    }
    if (payload.failedCount > 0) {
      notes.push(`โหลดไม่สำเร็จ ${payload.failedCount.toLocaleString('th-TH')} คน`);
    }
    return notes.length ? `${base} · ${notes.join(' · ')}` : base;
  });

  protected readonly chartOptions = computed<SfHeatmapOptions>(() => {
    const chart = this.chart();
    const rows = chart?.yLabels.length ?? 1;
    const height =
      this.scope() === 'team'
        ? `${Math.min(560, Math.max(220, rows * 36 + 120))}px`
        : '320px';
    return {
      height,
      xTitle: 'สัปดาห์',
      yTitle: this.scope() === 'team' ? 'คนในทีม' : 'วัน',
    };
  });

  constructor() {
    effect(() => {
      const scope = this.scope();
      const teamId = scope === 'team' ? this.teamIdForScope() : '';
      void this.load(scope, teamId);
    });
  }

  private teamIdForScope(): string {
    if (effectiveRole() === 'member') return this.workspace.selfTeamId();
    return this.workspace.teamId();
  }

  private requestSeq = 0;

  private async load(scope: 'self' | 'team', teamId: string): Promise<void> {
    const seq = ++this.requestSeq;
    this.loading.set(true);
    this.emptyMessage.set(EMPTY_MESSAGE);
    try {
      const payload = await this.api.getGitActivityHeatmap({
        scope,
        teamId: teamId || undefined,
        days: 84,
      });
      if (seq !== this.requestSeq) return;
      this.payload.set(payload);
      if (payload.message) this.emptyMessage.set(payload.message);
      else if (!payload.configured) this.emptyMessage.set('ยังไม่ได้ตั้งค่า GitLab (mygitplus) จึงยังไม่มีข้อมูลกิจกรรม');
      else this.emptyMessage.set('ยังไม่มีกิจกรรม Git จาก mygitplus ในช่วงนี้');
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.payload.set(null);
      const status = err instanceof ApiError ? err.status : 0;
      this.emptyMessage.set(
        status === 403
          ? 'ไม่มีสิทธิ์ดูกิจกรรม Git นอกขอบเขตทีม'
          : 'โหลดกิจกรรม Git จาก mygitplus ไม่สำเร็จ',
      );
    } finally {
      if (seq === this.requestSeq) this.loading.set(false);
    }
  }
}
