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
  AccumulationChartComponent,
  AccumulationChartModel,
  AccumulationChartModule,
  AccumulationDataLabelService,
  AccumulationLegendService,
  AccumulationTooltipService,
  ExportService,
  IPointEventArgs,
  LegendSettingsModel,
  PieSeriesService,
  TooltipSettingsModel,
} from '@syncfusion/ej2-angular-charts';
import { SfButtonComponent } from '../sf-button/sf-button';
import { ThemeService } from '../../../core/theme.service';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { prismChartPalette } from '../../ui/palette';
import {
  CHART_FONT,
  decorateChartLegend,
  decorateChartTooltip,
  resolveChartPalette,
  resolveChartHeight,
} from '../chart-template';
import { sfOption, watchSfOptions } from '../sf-options';

const DONUT_BOUND = [
  'height',
  'theme',
  'background',
  'legendSettings',
  'tooltip',
  'centerLabel',
  'enableSmartLabels',
  'enableAnimation',
  'innerRadius',
  'radius',
  'centerSubLabel',
  'exportable',
  'exportFileName',
  'showDataLabel',
  'palettes',
  'legend',
  'motion',
] as const;

export interface SfDonutChartOptions extends Partial<Omit<AccumulationChartModel, 'centerLabel'>> {
  height?: string;
  innerRadius?: string;
  radius?: string;
  centerLabel?: string;
  centerSubLabel?: string;
  exportable?: boolean;
  exportFileName?: string;
  /** false ซ่อนตัวเลขในชิ้น — ใช้เมื่อสีชิ้นอ่อนจนตัวอักษรขาวอ่านไม่ได้ */
  showDataLabel?: boolean;
  palettes?: string[];
  legend?: LegendSettingsModel;
  tooltip?: TooltipSettingsModel;
  enableSmartLabels?: boolean;
  motion?: MotionInput;
}

/**
 * No template donut wrapper. Template `app-sf-chart` cannot carry `data`,
 * `xName`, `yName`, and `pointClick`, so this Scorecard donut stays. Leftover
 * accumulation keys still pass through `options`.
 */
@Component({
  selector: 'app-sf-donut-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AccumulationChartModule, SfButtonComponent, MotionWrapperComponent],
  providers: [
    PieSeriesService,
    AccumulationLegendService,
    AccumulationTooltipService,
    AccumulationDataLabelService,
    ExportService,
  ],
  template: `
    <app-motion-wrapper
      [config]="options().motion"
      variant="scale-glass"
      [refreshKey]="motionRefreshKey()"
    >
    <div #hostBox class="sf-donut-wrap">
      @if (options().exportable) {
        <app-sf-button
          class="sf-donut-export"
          cssClass="e-small e-flat"
          iconCss="e-icons e-export"
          type="button"
          (click)="exportPng()"
        >
          PNG
        </app-sf-button>
      }
      @for (key of [rebuilds()]; track key) {
      <ejs-accumulationchart
        #donutRef
        style="display: block; width: 100%"
        [style.height]="resolvedHeight()"
        background="transparent"
        [theme]="theme.sfTheme()"
        [legendSettings]="resolvedLegend()"
        [tooltip]="resolvedTooltip()"
        [centerLabel]="centerLabelConfig()"
        [enableSmartLabels]="sfOption(options(), 'enableSmartLabels', true)"
        [enableAnimation]="true"
        (loaded)="drawnKey = key"
        (pointClick)="pointClick.emit($event)"
      >
        <e-accumulation-series-collection>
          <e-accumulation-series
            [dataSource]="data()"
            [xName]="xName()"
            [yName]="yName()"
            [innerRadius]="sfOption(options(), 'innerRadius', '68%')"
            [radius]="sfOption(options(), 'radius', '86%')"
            [palettes]="resolvedPalettes()"
            [border]="sliceBorder()"
            [dataLabel]="dataLabel()"
          ></e-accumulation-series>
        </e-accumulation-series-collection>
      </ejs-accumulationchart>
      }
    </div>
    </app-motion-wrapper>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
    .sf-donut-wrap {
      position: relative;
      width: 100%;
    }
    .sf-donut-export {
      position: absolute;
      top: 4px;
      right: 4px;
      z-index: 5;
    }
  `,
})
export class SfDonutChartComponent implements AfterViewInit, OnDestroy {
  protected readonly theme = inject(ThemeService);

  @ViewChild('donutRef') private donutRef?: AccumulationChartComponent;
  @ViewChild('hostBox') private hostBox?: ElementRef<HTMLElement>;
  private readonly donutQuery = viewChild<AccumulationChartComponent>('donutRef');
  protected readonly sfOption = sfOption;

  readonly data = input<object[]>([]);
  readonly xName = input<string>('x');
  readonly yName = input<string>('y');
  readonly options = input<SfDonutChartOptions>({});
  readonly pointClick = output<IPointEventArgs>();

  protected readonly defaultPalettes = computed(() => prismChartPalette(this.theme.isDark()));
  protected readonly resolvedPalettes = computed(
    () => resolveChartPalette(this.options().palettes, this.theme.isDark()) ?? this.defaultPalettes(),
  );
  protected readonly resolvedHeight = computed(() => resolveChartHeight(sfOption(this.options(), 'height', undefined)));
  protected readonly sliceBorder = computed(() => ({
    width: 2.5,
    color: this.theme.isDark() ? '#0c0f1c' : '#ffffff',
  }));
  protected readonly dataLabel = computed(() => ({
    visible: this.options().showDataLabel !== false,
    position: 'Inside',
    font: { fontFamily: CHART_FONT, fontWeight: '600', size: '12px', color: '#ffffff' },
  }));

  /**
   * New data that comes before the first drawing is done makes Syncfusion read an undefined series list
   * ("changeVisibleSeries … reading 'length'"), so that chart is built again. After that, data updates in place.
   */
  protected readonly rebuilds = signal(0);
  /** Build that finished its first drawing. */
  protected drawnKey = -1;

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private effectTimer?: ReturnType<typeof setTimeout>;
  private isDestroyed = false;

  protected readonly resolvedLegend = computed<LegendSettingsModel>(() =>
    decorateChartLegend(this.options().legend, {
      visible: true,
      position: 'Bottom',
      enablePages: false,
      textWrap: 'Wrap',
    }),
  );

  protected readonly resolvedTooltip = computed<TooltipSettingsModel>(() =>
    decorateChartTooltip(this.options().tooltip, { enable: true }),
  );

  protected readonly motionRefreshKey = computed(
    () => `${this.data().length}:${this.options().centerLabel ?? ''}`,
  );

  protected readonly centerLabelConfig = computed(() => {
    const text = this.options().centerLabel;
    if (!text) return {};
    const sub = this.options().centerSubLabel;
    // Syncfusion splits center text on the literal token `<br>` only.
    const line = syncfusionCenterBreak(text);
    const subLine = sub ? syncfusionCenterBreak(sub) : '';
    return {
      text: subLine ? `${line}<br>${subLine}` : line,
      textStyle: {
        fontFamily: CHART_FONT,
        fontWeight: '700',
        size: '13px',
        color: this.theme.isDark() ? '#f8fafc' : '#142b50',
      },
    };
  });

  constructor() {
    watchSfOptions(this.donutQuery, this.options, DONUT_BOUND);
    effect(() => {
      this.data();
      this.options();
      untracked(() => {
        if (this.drawnKey !== this.rebuilds()) this.rebuilds.update((n) => n + 1);
      });
    });
    effect(() => {
      // Refresh reactive centerLabel color whenever theme switches
      this.theme.isDark();
      const cfg = this.centerLabelConfig();
      if (this.effectTimer) clearTimeout(this.effectTimer);
      this.effectTimer = setTimeout(() => {
        if (!this.isDestroyed && this.donutRef && !this.donutRef.isDestroyed) {
          this.donutRef.centerLabel = cfg;
          this.donutRef.refresh();
        }
      }, 40);
    });
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined' && this.hostBox?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.resizeTimer) clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => {
          if (!this.isDestroyed && this.donutRef && !this.donutRef.isDestroyed) {
            this.donutRef.refresh();
          }
        }, 150);
      });
      this.resizeObserver.observe(this.hostBox.nativeElement);
    }
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    if (this.effectTimer) clearTimeout(this.effectTimer);
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }

  exportPng(fileName?: string): void {
    this.donutRef?.exportModule?.export('PNG', fileName || this.options().exportFileName || 'donut-chart');
  }

  instance(): AccumulationChartComponent | undefined {
    return this.donutRef;
  }
}

/** Accumulation centerLabel only breaks lines on `<br>`, not `<br/>`. */
function syncfusionCenterBreak(value: string): string {
  return value.replace(/<br\s*\/?>/gi, '<br>');
}
