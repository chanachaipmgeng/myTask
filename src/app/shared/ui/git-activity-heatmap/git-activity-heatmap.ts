import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import type { ICellClickEventArgs } from '@syncfusion/ej2-angular-heatmap';
import {
  ContributionDay,
  GitActivityHeatmapPayload,
  GitActivityRow,
  buildGitActivityHeatmap,
  formatThaiDayMonth,
  gitActivityKindLabel,
  isGitContribution,
  mondayOf,
  weekdayLabel,
} from '../../../../../shared/domain/gitlab-activity';
import { effectiveRole } from '../../../core/admin-settings';
import { ApiClient, ApiError } from '../../../core/api-client';
import { ChartDrillRequest, ChartDrillRow, ChartDrillService } from '../../../core/chart-drill.service';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { SfHeatmapComponent, SfHeatmapOptions } from '../../sf/sf-heatmap/sf-heatmap';
import { SectionCardComponent } from '../section-card/section-card';
import { formatDateOnly, formatDateTime } from '../date-format';

const EMPTY_MESSAGE = 'ยังไม่มีข้อมูลกิจกรรม Git จาก mygitplus';

/** Same look-back as the heatmap request (person feed accepts 7–365 days). */
function payloadDays(payload: GitActivityHeatmapPayload | null): number {
  return Math.min(365, Math.max(7, payload?.days || 84));
}

@Component({
  selector: 'app-git-activity-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SectionCardComponent, SfHeatmapComponent],
  templateUrl: './git-activity-heatmap.html',
})
export class GitActivityHeatmapComponent {
  private readonly api = inject(ApiClient);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly chartDrill = inject(ChartDrillService);

  /** `self` = คนที่ล็อกอิน · `team` = ทีมในขอบเขตที่มองเห็น */
  readonly scope = input<'self' | 'team'>('self');
  /** แสดงเป็นแถบกะทัดรัด 1 บรรทัดเมื่อไม่มีข้อมูล (เหมาะกับหน้า Bento) */
  readonly compactWhenEmpty = input<boolean>(false);
  /** The host page already says GitLab is not connected: show a plain "no data" line instead of repeating it. */
  readonly connectionExplained = input<boolean>(false);
  /** Number of activities shown (null while loading), for a count badge on a parent tab. */
  readonly totalChange = output<number | null>();

  protected readonly loading = signal(true);
  protected readonly payload = signal<GitActivityHeatmapPayload | null>(null);
  protected readonly emptyMessage = signal(EMPTY_MESSAGE);
  protected readonly shownEmptyMessage = computed(() => {
    const payload = this.payload();
    return this.connectionExplained() && payload && !payload.configured
      ? 'ยังไม่มีข้อมูลกิจกรรม Git'
      : this.emptyMessage();
  });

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
    const base = 'เหตุการณ์ Push, MR และคอมเมนต์จาก mygitplus · 12 สัปดาห์ · ไม่ได้ใช้คิดคะแนน · กดที่กราฟเพื่อดูรายละเอียด';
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
    if (payload.historyFrom && payload.historyFrom > payload.from) {
      notes.push(`GitLab ส่งกิจกรรมได้ถึงวันที่ ${formatDateOnly(payload.historyFrom)} ก่อนหน้านั้นอาจขาดหาย`);
    }
    return notes.length ? `${base} · ${notes.join(' · ')}` : base;
  });

  protected readonly chartOptions = computed<SfHeatmapOptions>(() => {
    const chart = this.chart();
    const rows = chart?.yLabels.length ?? 1;
    const height =
      this.scope() === 'team'
        ? `${Math.max(240, rows * 28 + 110)}px`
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
    effect(() => {
      this.totalChange.emit(this.loading() ? null : (this.chart()?.total ?? 0));
    });
  }

  /**
   * Cell click → the days behind the cell (same day/week bucketing as buildGitActivityHeatmap),
   * then — when the person's event feed covers the cell exactly — the individual Push / MR / comment events.
   */
  protected onCellClick(args: ICellClickEventArgs): void {
    const payload = this.payload();
    const heat = this.chart();
    if (!payload || !heat) return;
    const xLabel = String(args.xLabel ?? '');
    const yLabel = String(args.yLabel ?? '');
    const team = payload.scope === 'team';
    const series = team ? payload.series[heat.yLabels.indexOf(yLabel)] : payload.series[0];
    if (!series) return;
    const inWeek = (day: ContributionDay) =>
      /^\d{4}-\d{2}-\d{2}$/.test(day.date) && formatThaiDayMonth(mondayOf(day.date)) === xLabel;
    const days = series.days.filter((day) => inWeek(day) && (team || weekdayLabel(day.date) === yLabel));
    const total = days.reduce((sum, day) => sum + Math.max(0, day.count || 0), 0);
    const who = series.nickname?.trim() || series.personId;
    const title = team ? `กิจกรรม Git ของ ${who} · สัปดาห์ ${xLabel}` : `กิจกรรม Git วัน${yLabel} สัปดาห์ ${xLabel}`;
    const request: ChartDrillRequest = {
      title,
      subtitle: `${total.toLocaleString('th-TH')} กิจกรรม`,
      emptyText: 'ไม่มีกิจกรรม Git ในช่องนี้',
      more: {
        label: 'ดูกิจกรรม Git ทั้งหมดของคนนี้',
        commands: ['/workspace/people', series.personId],
        queryParams: { tab: 'git' },
      },
      rows: days
        .filter((day) => day.count > 0)
        .map((day) => ({
          key: day.date,
          title: `วัน${weekdayLabel(day.date)} ${formatDateOnly(day.date)}`,
          meta: formatDateOnly(day.date),
          value: `${day.count.toLocaleString('th-TH')} กิจกรรม`,
        })),
    };
    this.chartDrill.open(request);
    if (total > 0) void this.enrichCellDrill(request, series.personId, new Set(days.map((d) => d.date)), total);
  }

  /** Swap the per-day rows for the actual events, only when they add up to the same count. */
  private async enrichCellDrill(
    request: ChartDrillRequest,
    personId: string,
    dates: ReadonlySet<string>,
    total: number,
  ): Promise<void> {
    let events: GitActivityRow[];
    try {
      events = (await this.api.getPersonGitSummary(personId, { days: payloadDays(this.payload()) })).events ?? [];
    } catch {
      return;
    }
    if (this.chartDrill.current() !== request) return;
    const matched = events.filter((event) => isGitContribution(event) && dates.has((event.createdAt ?? '').slice(0, 10)));
    if (matched.length !== total) return;
    const rows: ChartDrillRow[] = matched
      .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
      .map((event) => ({
        key: event.id,
        title: event.detail || event.targetLabel || gitActivityKindLabel(event.kind),
        meta: [
          gitActivityKindLabel(event.kind),
          event.projectName,
          event.targetLabel && event.targetLabel !== event.detail ? event.targetLabel : '',
          formatDateTime(event.createdAt),
        ]
          .filter(Boolean)
          .join(' · '),
        value: event.commitCount > 0 ? `${event.commitCount} commit` : undefined,
        ticketId: event.ticketId || undefined,
      }));
    this.chartDrill.open({ ...request, rows });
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
      const payload = await Promise.race([
        this.api.getGitActivityHeatmap({
          scope,
          teamId: teamId || undefined,
          days: 84,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 12_000),
        ),
      ]);
      if (seq !== this.requestSeq) return;
      this.payload.set(payload);
      if (payload.message) this.emptyMessage.set(payload.message);
      else if (!payload.configured) this.emptyMessage.set('ยังไม่ได้ตั้งค่า GitLab (mygitplus) จึงยังไม่มีข้อมูลกิจกรรม');
      else this.emptyMessage.set('ยังไม่มีกิจกรรม Git จาก mygitplus ในช่วงนี้');
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.payload.set(null);
      const isTimeout = err instanceof Error && err.message === 'timeout';
      const status = err instanceof ApiError ? err.status : 0;
      this.emptyMessage.set(
        isTimeout
          ? 'เชื่อมต่อ mygitplus ช้าเกินกำหนด — ลองรีเฟรชหน้านี้อีกครั้ง'
          : status === 403
            ? 'ไม่มีสิทธิ์ดูกิจกรรม Git นอกขอบเขตทีม'
            : 'โหลดกิจกรรม Git จาก mygitplus ไม่สำเร็จ',
      );
    } finally {
      if (seq === this.requestSeq) this.loading.set(false);
    }
  }
}
