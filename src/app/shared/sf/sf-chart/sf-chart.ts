import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  AreaSeriesService,
  AxisModel,
  BarSeriesService,
  CategoryService,
  ChartComponent,
  ChartModel,
  ChartModule,
  ColumnSeriesService,
  CrosshairService,
  CrosshairSettingsModel,
  DataLabelService,
  DateTimeService,
  ExportService,
  IPointEventArgs,
  LegendService,
  LegendSettingsModel,
  LineSeriesService,
  PolarSeriesService,
  RadarSeriesService,
  ScatterSeriesService,
  SplineAreaSeriesService,
  SplineSeriesService,
  StackingAreaSeriesService,
  StackingBarSeriesService,
  StackingColumnSeriesService,
  StripLineService,
  TooltipService,
  TooltipSettingsModel,
  WaterfallSeriesService,
  ZoomService,
  ZoomSettingsModel,
} from '@syncfusion/ej2-angular-charts';
import { SfButtonComponent } from '../sf-button/sf-button';
import { SfTooltipComponent } from '../sf-tooltip/sf-tooltip';
import { ThemeService } from '../../../core/theme.service';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { prismChartPalette } from '../../ui/palette';
import {
  CHART_FONT,
  chartCornerFor,
  decorateChartAxis,
  decorateChartLegend,
  decorateChartTooltip,
  resolveChartFill,
  resolveMarker,
  resolveChartHeight,
} from '../chart-template';
import { sfOption, watchSfOptions } from '../sf-options';

const CHART_BOUND = [
  'width',
  'height',
  'title',
  'titleStyle',
  'theme',
  'background',
  'palettes',
  'primaryXAxis',
  'primaryYAxis',
  'axes',
  'chartArea',
  'legendSettings',
  'tooltip',
  'crosshair',
  'zoomSettings',
  'enableAnimation',
  'margin',
  'exportable',
  'exportFileName',
  'zoomable',
  'fullscreenable',
  'legend',
  'motion',
] as const;

export interface SfChartSeriesConfig {
  type:
    | 'Column'
    | 'Bar'
    | 'Line'
    | 'Spline'
    | 'Area'
    | 'SplineArea'
    | 'StackingColumn'
    | 'StackingBar'
    | 'StackingArea'
    | 'Scatter'
    | 'Radar'
    | 'Polar'
    | 'Waterfall';
  dataSource: object[];
  xName: string;
  yName: string;
  name?: string;
  fill?: string;
  pointColorMapping?: string;
  yAxisName?: string;
  columnWidth?: number;
  width?: number;
  dashArray?: string;
  opacity?: number;
  cornerRadius?: { topLeft?: number; topRight?: number; bottomLeft?: number; bottomRight?: number };
  marker?: object;
  drawType?: 'Line' | 'Area' | 'Column' | 'Scatter';
  tooltipMappingName?: string;
  /** ดัชนีแท่งสรุปของ Waterfall (นับจาก 0) */
  sumIndexes?: number[];
  negativeFillColor?: string;
  summaryFillColor?: string;
  connector?: { color?: string; width?: number; dashArray?: string };
}

const SCATTER_BANDS: { band: 'in' | 'partial' | 'out'; name: string; fill: string }[] = [
  { band: 'in', name: 'ในกรอบ', fill: '#10b981' },
  { band: 'partial', name: 'ขอบกรอบ', fill: '#f59e0b' },
  { band: 'out', name: 'นอกกรอบ', fill: '#e35d6a' },
];

/** แยกจุด Scatter ตามกรอบความแม่น เป็น 3 ชุดสี */
export function scatterBandSeries<T extends { band: 'in' | 'partial' | 'out' }>(
  points: readonly T[],
): SfChartSeriesConfig[] {
  const marker = { visible: true, width: 10, height: 10, shape: 'Circle', isFilled: true };
  return SCATTER_BANDS.map((item) => ({
    type: 'Scatter' as const,
    dataSource: points.filter((point) => point.band === item.band),
    xName: 'estimateMd',
    yName: 'ratio',
    name: item.name,
    fill: item.fill,
    tooltipMappingName: 'tip',
    marker,
  })).filter((series) => series.dataSource.length > 0);
}

/** แท่ง Waterfall ของส่วนประกอบคะแนนใบ — จุดสุดท้ายเป็นยอดรวม */
export function scorePartWaterfallSeries(points: readonly object[]): SfChartSeriesConfig[] {
  if (points.length === 0) {
    return [];
  }
  return [
    {
      type: 'Waterfall',
      dataSource: [...points],
      xName: 'label',
      yName: 'points',
      name: 'คะแนนใบเฉลี่ย',
      fill: '#0d9488',
      summaryFillColor: '#2746b3',
      negativeFillColor: '#e11d48',
      columnWidth: 0.55,
      connector: { color: '#94a3b8', width: 1.5 },
      sumIndexes: [points.length - 1],
      marker: {
        dataLabel: {
          visible: true,
          position: 'Outer',
          format: 'N1',
          font: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '11px' },
        },
      },
    },
  ];
}

/**
 * Adapted from the enterprise-shell chart. Series still include Radar, Polar,
 * and Waterfall. Pages still listen to `pointClick`. Colors stay on the Prism
 * palette. Template pie/doughnut series are not the Scorecard donut contract.
 */
export interface SfChartOptions extends Partial<Omit<ChartModel, 'height' | 'title' | 'tooltip' | 'series' | 'crosshair'>> {
  height?: string;
  title?: string;
  exportable?: boolean;
  exportFileName?: string;
  zoomable?: boolean;
  crosshair?: boolean;
  fullscreenable?: boolean;
  enableAnimation?: boolean;
  legend?: LegendSettingsModel;
  tooltip?: TooltipSettingsModel;
  margin?: { top?: number; right?: number; bottom?: number; left?: number };
  axes?: AxisModel[];
  motion?: MotionInput;
}

@Component({
  selector: 'app-sf-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChartModule, SfButtonComponent, MotionWrapperComponent, SfTooltipComponent],
  providers: [
    CategoryService,
    DateTimeService,
    ColumnSeriesService,
    BarSeriesService,
    LineSeriesService,
    SplineSeriesService,
    AreaSeriesService,
    SplineAreaSeriesService,
    StackingColumnSeriesService,
    StackingBarSeriesService,
    StackingAreaSeriesService,
    ScatterSeriesService,
    WaterfallSeriesService,
    RadarSeriesService,
    PolarSeriesService,
    LegendService,
    TooltipService,
    DataLabelService,
    StripLineService,
    ZoomService,
    CrosshairService,
    ExportService,
  ],
  template: `
    <app-motion-wrapper
      [config]="options().motion"
      variant="scale-glass"
      [refreshKey]="motionRefreshKey()"
    >
    <div #hostBox class="sf-chart-wrap" [class.is-fullscreen]="fullscreen()" [class.is-radar]="isRadar()">
      @if (showControls()) {
        <div class="sf-chart-toolbar">
          @if (options().exportable) {
            <app-sf-button
              cssClass="e-small e-flat"
              iconCss="e-icons e-export"
              type="button"
              (click)="exportPng()"
            >
              PNG
            </app-sf-button>
          }
          @if (options().fullscreenable) {
            <app-sf-tooltip [content]="fullscreen() ? 'ปิดเต็มจอ' : 'ขยายกราฟ'" position="TopCenter">
            <app-sf-button
              cssClass="e-small e-flat sf-chart-icon-btn"
              type="button"
              [attr.aria-label]="fullscreen() ? 'ปิดเต็มจอ' : 'ขยายกราฟ'"
              (click)="toggleFullscreen()"
            >
              @if (fullscreen()) {
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              } @else {
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                </svg>
              }
            </app-sf-button>
            </app-sf-tooltip>
          }
        </div>
      }

      @for (chartKey of [chartInstanceKey()]; track chartKey) {
      <ejs-chart
        #chartRef
        style="display: block; width: 100%"
        [style.height]="fullscreen() ? 'calc(100vh - 96px)' : resolvedHeight()"
        background="transparent"
        [theme]="theme.sfTheme()"
        [palettes]="prismPalettes()"
        [title]="sfOption(options(), 'title', '')"
        [titleStyle]="titleStyle()"
        [primaryXAxis]="resolvedXAxis()"
        [primaryYAxis]="resolvedYAxis()"
        [axes]="resolvedAxes()"
        [chartArea]="chartArea"
        [margin]="resolvedMargin()"
        [legendSettings]="resolvedLegend()"
        [tooltip]="resolvedTooltip()"
        [zoomSettings]="zoomSettings()"
        [crosshair]="crosshairSettings()"
        [enableAnimation]="sfOption(options(), 'enableAnimation', true)"
        (loaded)="drawnKey = chartKey"
        (pointClick)="pointClick.emit($event)"
      >
        <e-series-collection>
          @for (s of displaySeries(); track s.name || s.yName || $index) {
            <e-series
              [type]="s.type"
              [drawType]="s.drawType ?? 'Line'"
              [dataSource]="s.dataSource ?? []"
              [xName]="s.xName"
              [yName]="s.yName"
              [name]="s.name!"
              [fill]="s.fill!"
              [pointColorMapping]="s.pointColorMapping!"
              [yAxisName]="s.yAxisName!"
              [columnWidth]="s.columnWidth ?? 0.56"
              [width]="s.width ?? 2.5"
              [dashArray]="s.dashArray!"
              [opacity]="s.opacity ?? 1"
              [cornerRadius]="s.cornerRadius"
              [marker]="s.marker"
              [tooltipMappingName]="s.tooltipMappingName!"
              [sumIndexes]="s.sumIndexes!"
              [negativeFillColor]="s.negativeFillColor!"
              [summaryFillColor]="s.summaryFillColor!"
              [connector]="s.connector!"
            ></e-series>
          }
        </e-series-collection>
      </ejs-chart>
      }
    </div>
    </app-motion-wrapper>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
      min-width: 0;
    }
    :host:has(.is-radar) {
      min-width: 400px;
      width: max(100%, 400px);
    }
    .sf-chart-wrap {
      position: relative;
      width: 100%;
    }
    .sf-chart-wrap.is-radar {
      min-width: 400px;
    }
    .sf-chart-wrap.is-fullscreen {
      position: fixed;
      inset: 16px;
      z-index: 1400;
      padding: 20px;
      border-radius: var(--radius-panel, 24px);
      background: var(--surface-glass-strong, #0f172a);
      backdrop-filter: blur(24px);
      border: 1px solid var(--border-glass);
      box-shadow: var(--shadow-floating);
    }
    .sf-chart-toolbar {
      position: absolute;
      top: -4px;
      right: 2px;
      z-index: 5;
      display: inline-flex;
      border-radius: 8px;
      background: var(--surface-glass-strong, rgba(255, 255, 255, 0.85));
      backdrop-filter: blur(8px);
      align-items: center;
      gap: 4px;
    }
  `,
})
export class SfChartComponent implements AfterViewInit, OnDestroy {
  protected readonly theme = inject(ThemeService);

  @ViewChild('chartRef') private chartRef?: ChartComponent;
  @ViewChild('hostBox') private hostBox?: ElementRef<HTMLElement>;
  private readonly chartQuery = viewChild<ChartComponent>('chartRef');
  protected readonly sfOption = sfOption;

  readonly series = input<readonly SfChartSeriesConfig[]>([]);
  readonly primaryXAxis = input<AxisModel>({ valueType: 'Category' });
  readonly primaryYAxis = input<AxisModel>({});
  readonly options = input<SfChartOptions>({});
  /** คลิกจุด/แท่งบนกราฟ — ใช้ drilldown ไปใบงานหรือตั้งตัวกรอง */
  readonly pointClick = output<IPointEventArgs>();

  protected readonly fullscreen = signal(false);
  protected readonly chartArea = { border: { width: 0 } };
  protected readonly prismPalettes = computed(() => prismChartPalette(this.theme.isDark()));
  protected readonly isRadar = computed(() =>
    this.series().some((s) => s.type === 'Radar' || s.type === 'Polar'),
  );
  /**
   * The chart is rebuilt when the theme or the set of series changes. Adding or removing
   * <e-series> on a live chart makes Syncfusion read an undefined series list
   * ("getVisibleSeries … reading 'length'"); data changes still update in place. New data that comes
   * before the first drawing is done hits the same error, so that chart is rebuilt as well.
   */
  protected readonly chartInstanceKey = computed(() =>
    [this.rebuilds(), this.theme.sfTheme(), ...this.series().map((s) => `${s.type}:${s.name ?? s.yName}`)].join('|'),
  );
  private readonly rebuilds = signal(0);
  /** Key of the chart that finished its first drawing. */
  protected drawnKey = '';
  protected readonly displaySeries = computed(() => {
    const dark = this.theme.isDark();
    const list = this.series();
    return list.map((series, index) => ({
      ...series,
      fill: resolveChartFill(series.fill, dark),
      marker: resolveMarker(series.marker, dark),
      cornerRadius: chartCornerFor(series.type, index, list),
      negativeFillColor: resolveChartFill(series.negativeFillColor, dark),
      summaryFillColor: resolveChartFill(series.summaryFillColor, dark),
    }));
  });
  protected readonly resolvedXAxis = computed(() =>
    decorateChartAxis(this.primaryXAxis(), this.theme.isDark(), this.isRadar() ? 'radar' : 'cartesian', 'x'),
  );
  protected readonly resolvedYAxis = computed(() =>
    decorateChartAxis(this.primaryYAxis(), this.theme.isDark(), this.isRadar() ? 'radar' : 'cartesian', 'y'),
  );
  protected readonly resolvedAxes = computed(() =>
    (this.options().axes ?? []).map((axis) =>
      decorateChartAxis(axis, this.theme.isDark(), 'cartesian', 'y'),
    ),
  );
  protected readonly titleStyle = computed(() => ({
    fontFamily: CHART_FONT,
    size: '14px',
    fontWeight: '600',
  }));

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private isDestroyed = false;

  protected readonly resolvedHeight = computed(() => resolveChartHeight(sfOption(this.options(), 'height', undefined)));
  protected readonly motionRefreshKey = computed(() =>
    this.series()
      .map((s) => `${s.name ?? s.yName}:${s.dataSource?.length ?? 0}`)
      .join('|'),
  );
  protected readonly showControls = computed(
    () => Boolean(this.options().exportable || this.options().fullscreenable),
  );
  protected readonly resolvedMargin = computed(
    () => sfOption(this.options(), 'margin', { top: 14, right: 20, bottom: 20, left: 12 }),
  );
  protected readonly resolvedLegend = computed<LegendSettingsModel>(() =>
    decorateChartLegend(this.options().legend ?? this.options().legendSettings, {
      visible: true,
      position: 'Top',
      enablePages: false,
    }),
  );
  protected readonly resolvedTooltip = computed<TooltipSettingsModel>(() =>
    decorateChartTooltip(this.options().tooltip, {
      enable: true,
      shared: true,
    }),
  );
  /** ซูมด้วยการลากคลุมเท่านั้น — ถ้าให้ล้อเมาส์ซูมด้วย หน้าจะเลื่อนผ่านกราฟไม่ได้ */
  protected readonly zoomSettings = computed<ZoomSettingsModel>(() =>
    this.options().zoomable
      ? { enableSelectionZooming: true, enableMouseWheelZooming: false, enablePan: true, mode: 'X' }
      : { enableSelectionZooming: false },
  );
  protected readonly crosshairSettings = computed<CrosshairSettingsModel>(() =>
    this.options().crosshair ? { enable: true, lineType: 'Vertical' } : { enable: false },
  );

  constructor() {
    watchSfOptions(this.chartQuery, this.options, CHART_BOUND);
    effect(() => {
      this.series();
      this.primaryXAxis();
      this.primaryYAxis();
      this.options();
      untracked(() => {
        if (this.drawnKey !== this.chartInstanceKey()) this.rebuilds.update((n) => n + 1);
      });
    });
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined' && this.hostBox?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.resizeTimer) clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => {
          if (!this.isDestroyed && this.chartRef && !this.chartRef.isDestroyed) {
            this.chartRef.refresh();
          }
        }, 150);
      });
      this.resizeObserver.observe(this.hostBox.nativeElement);
    }
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }

  exportPng(fileName?: string): void {
    this.chartRef?.exportModule?.export('PNG', fileName || this.options().exportFileName || 'chart');
  }

  toggleFullscreen(): void {
    this.fullscreen.update((v) => !v);
    setTimeout(() => {
      if (!this.isDestroyed && this.chartRef && !this.chartRef.isDestroyed) {
        this.chartRef.refresh();
      }
    }, 100);
  }

  instance(): ChartComponent | undefined {
    return this.chartRef;
  }
}
