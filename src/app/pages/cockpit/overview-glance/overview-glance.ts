import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { EmployeeLeave, Person, Ticket } from '../../../core/models';
import { ThemeService } from '../../../core/theme.service';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../../shared/sf/sf-donut-chart/sf-donut-chart';
import { FilterChipOption, FilterChipsComponent, SectionCardComponent } from '../../../shared/ui';
import {
  OverviewPulseBar,
  OverviewPulseRange,
  OverviewStanceRow,
  StanceCounts,
  TaskSliceId,
  buildOverviewGlance,
  stanceSegments,
} from '../../../../../shared/domain/overview-glance';

const SLICE_COLOR: Record<TaskSliceId, { light: string; dark: string }> = {
  waiting: { light: '#e6ebf4', dark: '#3d4663' },
  progress: { light: '#f59e0b', dark: '#fbbf24' },
  review: { light: '#7c3aed', dark: '#a78bfa' },
  done: { light: '#1c2030', dark: '#f4f7fb' },
};

@Component({
  selector: 'app-overview-glance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, SectionCardComponent, FilterChipsComponent, SfDonutChartComponent],
  templateUrl: './overview-glance.html',
  styleUrl: './overview-glance.scss',
})
export class OverviewGlanceComponent {
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly theme = inject(ThemeService);

  readonly tickets = input<readonly Ticket[]>([]);
  readonly people = input<readonly Person[]>([]);
  readonly leaves = input<readonly EmployeeLeave[]>([]);
  readonly scopeLabel = input('ทุกทีม');
  readonly canOpenHandoff = input(false);

  protected readonly pulseRange = signal<OverviewPulseRange>('7d');
  protected readonly pulseRanges: FilterChipOption[] = [
    { id: '7d', label: '7 วัน' },
    { id: '8w', label: '8 สัปดาห์' },
    { id: '6m', label: '6 เดือน' },
  ];

  protected readonly glance = computed(() =>
    buildOverviewGlance({
      tickets: this.tickets(),
      people: this.people(),
      leaves: this.leaves(),
      range: this.pulseRange(),
      canOpenHandoff: this.canOpenHandoff(),
    }),
  );

  protected readonly taskDonutData = computed(() =>
    this.glance()
      .taskStatus.slices.filter((slice) => slice.count > 0)
      .map((slice) => ({ label: slice.label, count: slice.count })),
  );

  protected readonly taskDonutOptions = computed<SfDonutChartOptions>(() => {
    const dark = this.theme.isDark();
    const status = this.glance().taskStatus;
    const palettes = status.slices
      .filter((slice) => slice.count > 0)
      .map((slice) => (dark ? SLICE_COLOR[slice.id].dark : SLICE_COLOR[slice.id].light));
    return {
      height: '168px',
      innerRadius: '68%',
      radius: '88%',
      palettes,
      centerLabel: `${status.donePct}%`,
      centerSubLabel: 'เสร็จ',
      legend: { visible: false },
      tooltip: { enable: true },
      showDataLabel: false,
      enableSmartLabels: false,
    };
  });

  protected readonly pulseScale = computed(() => {
    const bars = this.glance().pulse.bars;
    const peak = bars.reduce((max, bar) => Math.max(max, bar.effortMd, bar.capacityMd), 0);
    return peak > 0 ? peak : 1;
  });

  protected readonly pulseLine = computed(() => {
    const bars = this.glance().pulse.bars;
    const scale = this.pulseScale();
    if (bars.length === 0) return '';
    return bars
      .map((bar, index) => {
        const x = ((index + 0.5) / bars.length) * 100;
        const y = 100 - (bar.effortMd / scale) * 100;
        return `${x},${y}`;
      })
      .join(' ');
  });

  protected segments(counts: StanceCounts) {
    return stanceSegments(counts);
  }

  protected barHeight(value: number): number {
    return Math.max(0, Math.min(100, (value / this.pulseScale()) * 100));
  }

  protected formatMd(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }

  protected sliceColor(id: TaskSliceId): string {
    const tone = SLICE_COLOR[id];
    return this.theme.isDark() ? tone.dark : tone.light;
  }

  protected rowLabel(row: OverviewStanceRow): string {
    const counts = row.counts;
    return `${row.label} ${counts.total} รายการ เสร็จ ${counts.done} กำลังทำ ${counts.moving} รอ ${counts.waiting}`;
  }

  protected onPulseRange(id: string): void {
    if (id === '7d' || id === '8w' || id === '6m') {
      this.pulseRange.set(id);
    }
  }

  protected open(route: string): void {
    void this.workspace.navigateWithFilter([route]);
  }

  protected trackBar(_index: number, bar: OverviewPulseBar): string {
    return bar.key;
  }
}
