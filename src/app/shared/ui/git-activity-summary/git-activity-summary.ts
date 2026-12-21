import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GitActivityHeatmapPayload, mondayOf } from '../../../../../shared/domain/gitlab-activity';
import { todayInBangkok } from '../../../../../shared/domain/workflow';
import { effectiveRole } from '../../../core/admin-settings';
import { ApiClient } from '../../../core/api-client';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { formatDateTime } from '../date-format';
import { PersonAvatarComponent } from '../person-avatar/person-avatar';

const TOP_LIMIT = 6;

/** Compact Git activity for an aside: totals, 12 weekly bars, most active people, last update. */
@Component({
  selector: 'app-git-activity-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PersonAvatarComponent, RouterLink, SfButtonComponent],
  templateUrl: './git-activity-summary.html',
  styleUrl: './git-activity-summary.scss',
})
export class GitActivitySummaryComponent {
  private readonly api = inject(ApiClient);
  private readonly workspace = inject(WorkspaceFilter);

  readonly scope = input<'self' | 'team'>('self');
  /** The host page already says GitLab is not connected: show a plain "no data" line instead of repeating it. */
  readonly connectionExplained = input<boolean>(false);
  /** "ดูแผนภาพเต็ม" — the page switches to its full heatmap. */
  readonly openFull = output<void>();

  protected readonly loading = signal(true);
  protected readonly refreshing = signal(false);
  protected readonly payload = signal<GitActivityHeatmapPayload | null>(null);
  protected readonly failed = signal(false);

  private readonly series = computed(() => (this.payload()?.configured ? this.payload()!.series : []));

  protected readonly total = computed(() => this.series().reduce((sum, s) => sum + s.total, 0));

  protected readonly weeks = computed(() => {
    const buckets = new Map<string, number>();
    for (const s of this.series()) {
      for (const day of s.days) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue;
        const week = mondayOf(day.date);
        buckets.set(week, (buckets.get(week) ?? 0) + Math.max(0, day.count || 0));
      }
    }
    const list = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12);
    const max = Math.max(1, ...list.map(([, n]) => n));
    return list.map(([week, count]) => ({ week, count, pct: Math.round((count / max) * 100) }));
  });

  protected readonly thisWeek = computed(() => {
    const monday = mondayOf(todayInBangkok());
    return this.weeks().find((w) => w.week === monday)?.count ?? 0;
  });

  /** Team: people with any activity · Self: days with any activity. */
  protected readonly activeCount = computed(() => {
    if (this.scope() === 'team') return this.series().filter((s) => s.total > 0).length;
    const days = new Set<string>();
    for (const s of this.series()) for (const d of s.days) if (d.count > 0) days.add(d.date);
    return days.size;
  });

  protected readonly topPeople = computed(() => {
    const list = [...this.series()].filter((s) => s.total > 0).sort((a, b) => b.total - a.total).slice(0, TOP_LIMIT);
    const max = Math.max(1, ...list.map((s) => s.total));
    return list.map((s) => ({ ...s, pct: Math.round((s.total / max) * 100) }));
  });

  protected readonly lastDay = computed(() => {
    let last = '';
    for (const s of this.series()) for (const d of s.days) if (d.count > 0 && d.date > last) last = d.date;
    return last;
  });

  protected readonly updatedLabel = computed(() => {
    const at = this.payload()?.fetchedAt;
    return at ? formatDateTime(at) : '';
  });

  protected readonly message = computed(() => {
    if (this.failed()) return 'โหลดกิจกรรม Git ไม่สำเร็จ';
    const p = this.payload();
    if (!p) return '';
    if (!p.configured && this.connectionExplained()) return 'ยังไม่มีข้อมูลกิจกรรม Git';
    if (p.message && this.total() === 0) return p.message;
    if (!p.configured) return 'ยังไม่ได้ตั้งค่า GitLab (mygitplus)';
    return this.total() === 0 ? 'ยังไม่มีกิจกรรม Git ในช่วงนี้' : '';
  });

  constructor() {
    effect(() => {
      const scope = this.scope();
      const teamId = scope === 'team' ? this.teamIdForScope() : '';
      void this.load(scope, teamId, false);
    });
  }

  protected refresh(): void {
    const scope = this.scope();
    void this.load(scope, scope === 'team' ? this.teamIdForScope() : '', true);
  }

  private teamIdForScope(): string {
    return effectiveRole() === 'member' ? this.workspace.selfTeamId() : this.workspace.teamId();
  }

  private seq = 0;

  private async load(scope: 'self' | 'team', teamId: string, refresh: boolean): Promise<void> {
    const seq = ++this.seq;
    if (refresh) this.refreshing.set(true);
    else this.loading.set(true);
    try {
      const payload = await this.api.getGitActivityHeatmap({ scope, teamId: teamId || undefined, days: 84, refresh });
      if (seq !== this.seq) return;
      this.payload.set(payload);
      this.failed.set(false);
    } catch {
      if (seq !== this.seq) return;
      this.failed.set(true);
    } finally {
      if (seq === this.seq) {
        this.loading.set(false);
        this.refreshing.set(false);
      }
    }
  }
}
