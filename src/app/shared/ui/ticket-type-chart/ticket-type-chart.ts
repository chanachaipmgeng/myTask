import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { Ticket } from '../../../../../shared/domain/models';
import {
  TICKET_TYPE_OTHER,
  ticketTypeBreakdown,
  ticketsOfTypeRow,
  type TicketTypeMode,
} from '../../../../../shared/domain/ticket-types';
import { ChartDrillService, ChartPointArgs, chartPointIndex, chartSeriesIndex } from '../../../core/chart-drill.service';
import { ThemeService } from '../../../core/theme.service';
import { SfChartComponent, SfChartOptions, SfChartSeriesConfig } from '../../sf/sf-chart/sf-chart';
import { SfMessageComponent } from '../../sf/sf-message/sf-message';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';

/** A round tick step (1, 2 or 5 × 10ⁿ) giving about five ticks up to `max`. */
function roundTickStep(max: number): number {
  if (!(max > 0)) return 1;
  const raw = max / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / pow;
  return Math.max(1, (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow);
}
import { SectionCardComponent } from '../section-card/section-card';

const MODE_OPTIONS: FilterChipOption[] = [
  { id: 'op', label: 'ประเภท myProject', hint: 'ประเภทใบงานตามที่ตั้งใน myProject เช่น DEV-Bugs Fix' },
  { id: 'score', label: 'หมวดคะแนน', hint: 'หมวดที่สูตรคะแนนใช้: Feature, Ops, Bug-Fix, CR, Spike' },
];

/**
 * "ประเภทใบงาน" card shared by project, overview, person and team pages: how many tickets of each
 * type (open vs closed), switchable between the myProject type and the scoring category.
 * A bar opens the shared drill-down list (open or closed part of that type).
 */
@Component({
  selector: 'app-ticket-type-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SectionCardComponent, FilterChipsComponent, SfChartComponent, SfMessageComponent],
  template: `
    <app-section-card [title]="title()" [subtitle]="subtitleText()" [badge]="tickets().length.toLocaleString('th-TH') + ' ใบ'" badgeTone="info">
      <div actions>
        <app-filter-chips [options]="modeOptions" [value]="mode()" (valueChange)="setMode($event)" />
      </div>
      @if (rows().length === 0) {
        <app-sf-message content="ยังไม่มีใบงานในขอบเขตนี้" severity="Info" />
      } @else {
        <app-sf-chart
          [series]="series()"
          [primaryXAxis]="xAxis"
          [primaryYAxis]="yAxis()"
          [options]="chartOptions()"
          (pointClick)="onPointClick($event)"
        />
      }
    </app-section-card>
  `,
})
export class TicketTypeChartComponent {
  readonly tickets = input.required<readonly Ticket[]>();
  readonly title = input('ประเภทใบงาน');
  readonly subtitle = input('');
  /** Max bars before the rest fold into「อื่นๆ」. */
  readonly top = input(10);
  readonly exportFileName = input('ticket-types');

  private readonly theme = inject(ThemeService);
  private readonly chartDrill = inject(ChartDrillService);

  protected readonly modeOptions = MODE_OPTIONS;
  protected readonly mode = signal<TicketTypeMode>('op');

  protected readonly rows = computed(() => ticketTypeBreakdown(this.tickets(), this.mode(), this.top()));

  protected readonly subtitleText = computed(() => {
    const base = this.subtitle() || 'จำนวนใบแยกตามประเภท · แท่งแบ่งเปิดอยู่ / ปิดแล้ว';
    return `${base} · กดที่แท่งเพื่อดูใบงาน`;
  });

  protected readonly series = computed<SfChartSeriesConfig[]>(() => {
    // Largest type on top: Bar charts draw the first category at the bottom.
    const data = [...this.rows()].reverse();
    const dark = this.theme.isDark();
    return [
      {
        type: 'StackingBar',
        dataSource: data,
        xName: 'label',
        yName: 'open',
        name: 'เปิดอยู่',
        fill: dark ? '#3b60dc' : '#2746b3',
        columnWidth: 0.6,
      },
      {
        type: 'StackingBar',
        dataSource: data,
        xName: 'label',
        yName: 'closed',
        name: 'ปิดแล้ว',
        fill: dark ? '#10b981' : '#059669',
        columnWidth: 0.6,
        cornerRadius: { topRight: 6, bottomRight: 6 },
      },
    ];
  });

  protected readonly xAxis = {
    valueType: 'Category' as const,
    majorGridLines: { width: 0 },
    labelIntersectAction: 'Trim' as const,
    maximumLabelWidth: 170,
  };
  /** Five or so round ticks: with thousands of closed tickets the default step drew 20+. */
  protected readonly yAxis = computed(() => ({
    title: 'ใบ',
    majorGridLines: { width: 1, dashArray: '4,4' },
    lineStyle: { width: 0 },
    minimum: 0,
    interval: roundTickStep(Math.max(0, ...this.rows().map((r) => r.open + r.closed))),
  }));

  protected readonly chartOptions = computed<SfChartOptions>(() => ({
    height: `${Math.max(220, this.rows().length * 34 + 90)}px`,
    exportable: true,
    fullscreenable: true,
    exportFileName: this.exportFileName(),
    legend: { visible: true, position: 'Top' },
    tooltip: { enable: true, shared: true },
    enableAnimation: true,
  }));

  protected setMode(raw: string): void {
    this.mode.set(raw === 'score' ? 'score' : 'op');
  }

  protected onPointClick(args: ChartPointArgs): void {
    const data = [...this.rows()].reverse();
    const row = data[chartPointIndex(args)];
    if (!row) return;
    const state = chartSeriesIndex(args) === 1 ? 'closed' : 'open';
    const tickets = ticketsOfTypeRow(this.tickets(), this.mode(), row, state);
    const label = row.label === TICKET_TYPE_OTHER ? `ประเภทอื่นๆ (${row.keys.length} ประเภท)` : row.label;
    this.chartDrill.openTickets(`ใบงานประเภท“${label}”· ${state === 'open' ? 'เปิดอยู่' : 'ปิดแล้ว'}`, tickets, {
      note: `ทั้งประเภท ${row.total} ใบ · เปิด ${row.open} · ปิด ${row.closed}`,
    });
  }
}
