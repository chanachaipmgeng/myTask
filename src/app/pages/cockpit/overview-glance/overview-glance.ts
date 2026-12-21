import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { SfButtonComponent } from '../../../shared/sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../../shared/sf/sf-tooltip/sf-tooltip';
import { EmployeeLeave, Person, Ticket } from '../../../core/models';
import { STALE_OVERDUE_DAYS } from '../../../core/work-views';
import { ThemeService } from '../../../core/theme.service';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartPointX } from '../../../core/chart-drill.service';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../../shared/sf/sf-chart/sf-chart';
import { SfDonutChartComponent, SfDonutChartOptions } from '../../../shared/sf/sf-donut-chart/sf-donut-chart';
import { FilterChipOption, FilterChipsComponent, SectionCardComponent } from '../../../shared/ui';
import {
  OverviewPulseRange,
  OverviewStanceRow,
  StanceCounts,
  TaskSliceId,
  WorkStance,
  buildOverviewGlance,
  stanceRowTickets,
  pulseBuckets,
  stanceSegments,
  ticketTaskSlice,
} from '../../../../../shared/domain/overview-glance';
import { todayInBangkok } from '../../../../../shared/domain/workflow';

const SLICE_COLOR: Record<TaskSliceId, { light: string; dark: string }> = {
  waiting: { light: '#64748b', dark: '#94a3b8' },
  progress: { light: '#2746b3', dark: '#4f73f0' },
  review: { light: '#7c3aed', dark: '#a855f7' },
  done: { light: '#10b981', dark: '#34d399' },
};

@Component({
  selector: 'app-overview-glance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, SfTooltipComponent, SectionCardComponent, FilterChipsComponent, SfDonutChartComponent, SfChartComponent],
  templateUrl: './overview-glance.html',
  styleUrl: './overview-glance.scss',
})
export class OverviewGlanceComponent {
  private readonly workspace = inject(WorkspaceFilter);
  protected readonly theme = inject(ThemeService);
  private readonly chartDrill = inject(ChartDrillService);

  readonly tickets = input<readonly Ticket[]>([]);
  readonly people = input<readonly Person[]>([]);
  readonly leaves = input<readonly EmployeeLeave[]>([]);
  readonly scopeLabel = input('ทุกทีม');
  readonly canOpenHandoff = input(false);
  /** «มุมมองของฉัน»: headings speak about my work, not the team's. */
  protected readonly isMine = computed(() => this.scopeLabel() === 'งานของฉัน');

  protected readonly pulseRange = signal<OverviewPulseRange>('6m');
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

  /** «ใบงาน» is the donut beside this card (same tickets, finer split), so the list leaves it out. */
  protected readonly stanceRows = computed(() => this.glance().rows.filter((row) => row.id !== 'tickets'));

  protected readonly taskDonutData = computed(() =>
    this.glance()
      .taskStatus.slices.filter((slice) => slice.count > 0)
      .map((slice) => ({ id: slice.id, label: slice.label, count: slice.count })),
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

  protected readonly pulseXAxis = computed(() => ({
    valueType: 'Category' as const,
    majorGridLines: { width: 0 as const },
    labelRotation: this.pulseRange() === '7d' ? 0 : -35,
  }));
  protected readonly pulseYAxis = computed(() => {
    const bars = this.glance().pulse.bars;
    const values = bars.flatMap((bar) => [bar.capacityMd, bar.effortMd]).filter((n) => Number.isFinite(n) && n >= 0);
    const sorted = [...values].sort((a, b) => a - b);
    const typical = sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * 0.9) - 1)] : 0;
    const peak = sorted.length ? sorted[sorted.length - 1] : 0;
    const cap = typical > 0 && peak > typical * 2.5 ? Math.ceil(typical * 1.35) : undefined;
    return {
      minimum: 0,
      title: 'MD',
      ...(cap ? { maximum: Math.max(cap, 1) } : {}),
    };
  });
  protected readonly pulseChartOptions: SfChartOptions = {
    height: '200px',
    legend: { visible: true, position: 'Bottom' },
    tooltip: { enable: true, shared: true, format: '${series.name}: <b>${point.y}</b> MD' },
    enableAnimation: true,
    margin: { top: 8, right: 8, bottom: 0, left: 0 },
  };
  protected readonly pulseSeries = computed<SfChartSeriesConfig[]>(() => {
    const dark = this.theme.isDark();
    const bars = this.glance().pulse.bars.map((bar) => ({
      label: bar.label,
      capacityMd: bar.capacityMd,
      effortMd: bar.effortMd,
      effortColor: bar.partial ? (dark ? '#fbbf24' : '#f59e0b') : dark ? '#4f73f0' : '#2746b3',
    }));
    return [
      {
        type: 'Column',
        dataSource: bars,
        xName: 'label',
        yName: 'capacityMd',
        name: 'โควตา',
        fill: dark ? '#94a3b8' : '#64748b',
        opacity: 0.45,
        columnWidth: 0.46,
      },
      {
        type: 'Column',
        dataSource: bars,
        xName: 'label',
        yName: 'effortMd',
        name: 'ใช้แล้ว',
        fill: dark ? '#4f73f0' : '#2746b3',
        pointColorMapping: 'effortColor',
        columnWidth: 0.46,
      },
      {
        type: 'Spline',
        dataSource: bars,
        xName: 'label',
        yName: 'effortMd',
        name: 'แนวโน้ม',
        fill: dark ? '#14b8a6' : '#0d9488',
        width: 2.5,
        marker: { visible: true, width: 6, height: 6, isFilled: true },
      },
    ];
  });

  protected segments(counts: StanceCounts) {
    return stanceSegments(counts);
  }

  protected formatMd(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    return rounded.toLocaleString('th-TH', {
      minimumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
      maximumFractionDigits: 1,
    });
  }

  protected sliceColor(id: TaskSliceId): string {
    const tone = SLICE_COLOR[id];
    return this.theme.isDark() ? tone.dark : tone.light;
  }

  protected rowLabel(row: OverviewStanceRow): string {
    const counts = row.counts;
    const id = row.id;
    return `${row.label} ${counts.total} รายการ ${this.stanceLabel('done', id)} ${counts.done} ${this.stanceLabel('moving', id)} ${counts.moving} ${this.stanceLabel('waiting', id)} ${counts.waiting}`;
  }

  /** Each row names its own colours: the SLA row counts deadlines, the review row has no «done». */
  protected stanceLabel(stance: WorkStance, rowId?: string): string {
    if (rowId === 'sla') {
      return stance === 'done' ? 'ไม่เลยกำหนด' : stance === 'moving' ? `ค้างเกิน ${STALE_OVERDUE_DAYS} วัน` : 'เลยกำหนด';
    }
    if (rowId === 'reviews') {
      return stance === 'done' ? 'ตรวจแล้ว' : stance === 'moving' ? 'กำลังตรวจ' : 'รอตรวจ';
    }
    return stance === 'done' ? 'เสร็จ' : stance === 'moving' ? 'กำลังดำเนินการ' : 'รอ';
  }

  /** The colours a row's bar can show, in bar order (the review queue is open tickets only). */
  protected legendKeys(row: OverviewStanceRow): WorkStance[] {
    return row.id === 'reviews' ? ['moving', 'waiting'] : ['done', 'moving', 'waiting'];
  }

  /** The figure under a row's total: what needs attention there, not a «0 เสร็จ» that cannot move. */
  protected figure(row: OverviewStanceRow): { count: number; label: string } {
    if (row.id === 'reviews') return { count: row.counts.waiting, label: 'รอตรวจ' };
    if (row.id === 'sla') return { count: row.counts.moving + row.counts.waiting, label: 'เลยกำหนด' };
    return { count: row.counts.done, label: this.stanceLabel('done', row.id) };
  }

  /** ตัวเลข/แถบของแถวสถานะ → ใบงานที่แถวนั้นนับ (ทั้งแถว หรือเฉพาะช่วงที่กด) */
  protected openRow(row: OverviewStanceRow, stance: WorkStance | null = null): void {
    const tickets = stanceRowTickets(row.id, this.tickets(), stance);
    const part = stance ? ` · ${this.stanceLabel(stance, row.id)}` : '';
    this.chartDrill.openTickets(`${row.label}${part}`, tickets, {
      note: row.id === 'projects' ? 'ใบงานทั้งหมดของโปรเจกต์ในกลุ่มนี้' : row.detail,
      more: { label: `เปิด${row.label}`, commands: [row.route] },
    });
  }

  /** ชิ้นโดนัทสถานะ → ใบงานในชิ้นนั้น (จัดชิ้นด้วย ticketTaskSlice เดียวกับตัวนับ) */
  protected onTaskSliceClick(args: ChartPointArgs): void {
    const rows = this.taskDonutData();
    const label = chartPointX(args);
    const row = rows.find((r) => r.label === label) ?? rows[chartPointIndex(args)];
    if (!row) return;
    const tickets = this.tickets().filter((t) => ticketTaskSlice(t) === row.id);
    this.chartDrill.openTickets(`ใบงานสถานะ“${row.label}”`, tickets);
  }

  /** แท่ง/เส้นจังหวะทีม → ใบที่ปิดในช่วงนั้น (MD ในกราฟนับจาก actual MD เหมือน buildTeamPulse) */
  protected onPulsePointClick(args: ChartPointArgs): void {
    const index = chartPointIndex(args);
    const bucket = pulseBuckets(this.pulseRange(), todayInBangkok().slice(0, 10))[index];
    const bar = this.glance().pulse.bars[index];
    if (!bucket || !bar) return;
    const tickets = this.tickets().filter((t) => {
      if (!t.closed) return false;
      const day = String(t.closedOn ?? '').slice(0, 10);
      return day >= bucket.from && day <= bucket.to;
    });
    this.chartDrill.openTickets(`ใบงานที่ปิดช่วง ${bucket.label}`, tickets, {
      note: `ใช้จริง ${this.formatMd(bar.effortMd)} MD จากโควตา ${this.formatMd(bar.capacityMd)} MD`,
    });
  }

  protected onPulseRange(id: string): void {
    if (id === '7d' || id === '8w' || id === '6m') {
      this.pulseRange.set(id);
    }
  }

  protected open(route: string): void {
    void this.workspace.navigateWithFilter([route]);
  }

}
