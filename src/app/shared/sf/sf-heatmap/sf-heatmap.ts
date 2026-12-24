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
  viewChild,
} from '@angular/core';
import {
  AdaptorService,
  HeatMapComponent,
  HeatMapModel,
  HeatMapModule,
  ICellClickEventArgs,
  LegendService,
  TooltipService,
} from '@syncfusion/ej2-angular-heatmap';
import type { AxisModel, CellSettingsModel, DataModel, LegendSettingsModel, PaletteSettingsModel } from '@syncfusion/ej2-heatmap';
import { ThemeService } from '../../../core/theme.service';
import { CHART_FONT, CHART_HEIGHT, resolveChartHeight } from '../chart-template';
import { sfOption, watchSfOptions } from '../sf-options';

const HEATMAP_BOUND = [
  'width',
  'height',
  'theme',
  'backgroundColor',
  'dataSource',
  'dataSourceSettings',
  'xAxis',
  'yAxis',
  'paletteSettings',
  'cellSettings',
  'legendSettings',
  'tooltipSettings',
  'showTooltip',
  'allowSelection',
  'xTitle',
  'yTitle',
  'variant',
  'showLabel',
  'minWidth',
] as const;

export interface SfHeatmapCell {
  x: string;
  y: string;
  value: number;
}

export interface SfHeatmapOptions extends Partial<HeatMapModel> {
  height?: string;
  xTitle?: string;
  yTitle?: string;
  /** index = ดัชนีคะแนน · activity = ความหนาแน่นที่แมปเป็น 8/65/80/100 */
  variant?: 'index' | 'activity';
  showLabel?: boolean;
  /** ความกว้างขั้นต่ำเมื่อคอลัมน์เยอะ เช่น ปฏิทินรายสัปดาห์ */
  minWidth?: string;
}

const INDEX_STOPS = [
  { value: 0, color: '#f43f5e', label: 'ต่ำ' },
  { value: 65, color: '#f59e0b', label: 'ต้องเร่ง' },
  { value: 80, color: '#0ea5e9', label: 'ผ่านเป้า' },
  { value: 100, color: '#10b981', label: 'ดีเยี่ยม' },
] as const;

/** ค่าที่ activityHeatValue แมปแล้ว ยังใช้ช่วงสีเดียวกับดัชนี */
const MAPPED_ACTIVITY_STOPS = [
  { value: 0, color: '#f43f5e', label: 'น้อย' },
  { value: 65, color: '#f59e0b', label: 'ปานกลาง' },
  { value: 80, color: '#0ea5e9', label: 'ค่อนข้างมาก' },
  { value: 100, color: '#10b981', label: 'หนาแน่น' },
] as const;

function gradientPalette(
  stops: readonly { value: number; color: string; label: string }[],
  emptyPointColor: string,
): PaletteSettingsModel {
  return {
    type: 'Gradient',
    emptyPointColor,
    palette: stops.map((stop) => ({ ...stop })),
  };
}

/** จำนวนเหตุการณ์จริง: 0 ว่าง, แล้วจึง 4 โทนเดิม */
function rawActivityPalette(emptyPointColor: string): PaletteSettingsModel {
  return {
    type: 'Fixed',
    emptyPointColor,
    palette: [
      // Solid colour: HeatMap drops the alpha of rgba() palette colours (rgba(148,163,184,.22) became
      // light grey #94a3b8 in dark mode).
      { value: 0, color: emptyPointColor, label: 'ไม่มี' },
      { value: 1, color: '#f43f5e', label: 'น้อย' },
      { value: 2, color: '#f59e0b', label: 'ปานกลาง' },
      { value: 4, color: '#0ea5e9', label: 'บ่อย' },
      { value: 7, color: '#10b981', label: 'หนาแน่น' },
    ],
  };
}

/**
 * Adapted from the enterprise-shell heatmap. Pages still bind `cells`,
 * `xLabels`, `yLabels`, `paletteMode`, and `(cellClick)`. Template `data` and
 * `cellSelected` are not the Scorecard contract.
 */
@Component({
  selector: 'app-sf-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HeatMapModule],
  providers: [LegendService, TooltipService, AdaptorService],
  template: `
    <div #hostBox class="sf-heatmap-wrap" [style.min-width]="sfOption(options(), 'minWidth', null)">
      @for (themeName of [theme.sfTheme()]; track themeName) {
        <ejs-heatmap
          #heatRef
          style="display: block; width: 100%"
          [style.height]="resolvedHeight()"
          [theme]="themeName"
          backgroundColor="transparent"
          [dataSource]="matrix()"
          [dataSourceSettings]="dataSettings"
          [xAxis]="xAxis()"
          [yAxis]="yAxis()"
          [paletteSettings]="palette()"
          [legendSettings]="legend"
          [cellSettings]="cellSettings()"
          [tooltipSettings]="tooltipSettings"
          [showTooltip]="true"
          [allowSelection]="false"
          (cellClick)="cellClick.emit($event)"
        ></ejs-heatmap>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
      min-width: 0;
    }
    .sf-heatmap-wrap {
      width: 100%;
    }
  `,
})
export class SfHeatmapComponent implements AfterViewInit, OnDestroy {
  protected readonly theme = inject(ThemeService);

  @ViewChild('heatRef') private heatRef?: HeatMapComponent;
  @ViewChild('hostBox') private hostBox?: ElementRef<HTMLElement>;
  private readonly heatQuery = viewChild<HeatMapComponent>('heatRef');
  protected readonly sfOption = sfOption;

  readonly cells = input<readonly SfHeatmapCell[]>([]);
  readonly xLabels = input<readonly string[]>([]);
  readonly yLabels = input<readonly string[]>([]);
  readonly options = input<SfHeatmapOptions>({});
  /** `index` = คะแนน 0–100 · `activity` = จำนวนเหตุการณ์ Git จริง */
  readonly paletteMode = input<'index' | 'activity'>('index');
  readonly showLabels = input(true);
  readonly valueFormat = input('N1');
  /** คลิกเซลล์ → drill ไป Person Workspace */
  readonly cellClick = output<ICellClickEventArgs>();

  protected readonly palette = computed(() => {
    // Solid hex (slate blended onto the card surface) — HeatMap converts colours without alpha.
    const empty = this.theme.isDark() ? '#232a3a' : '#eceef2';
    if (this.paletteMode() === 'activity') return rawActivityPalette(empty);
    if (this.options().variant === 'activity') return gradientPalette(MAPPED_ACTIVITY_STOPS, empty);
    return gradientPalette(INDEX_STOPS, empty);
  });
  protected readonly dataSettings: DataModel = {
    isJsonData: true,
    adaptorType: 'Cell',
    xDataMapping: 'x',
    yDataMapping: 'y',
    valueMapping: 'value',
  };
  protected readonly legend: LegendSettingsModel = {
    position: 'Bottom',
    alignment: 'Center',
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
  };
  protected readonly cellSettings = computed<CellSettingsModel>(() => ({
    showLabel: sfOption(this.options(), 'showLabel', this.showLabels()),
    format: sfOption(this.options(), 'showLabel', this.showLabels()) === false ? '' : this.valueFormat(),
    border: {
      width: 2,
      radius: 4,
      color: this.theme.isDark() ? '#0c0f1c' : '#ffffff',
    },
    textStyle: { fontFamily: CHART_FONT, size: '11px' },
  }));
  protected readonly tooltipSettings = {
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
  };

  protected readonly matrix = computed(() =>
    this.cells().map((cell) => ({ x: cell.x, y: cell.y, value: cell.value })),
  );
  protected readonly resolvedHeight = computed(() => resolveChartHeight(sfOption(this.options(), 'height', undefined), CHART_HEIGHT));
  protected readonly xAxis = computed<AxisModel>(() => ({
    labels: [...this.xLabels()],
    valueType: 'Category',
    labelRotation: this.xLabels().length > 18 ? -90 : this.xLabels().length > 6 ? -45 : 0,
    labelIntersectAction: 'Rotate45',
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
    title: {
      text: sfOption(this.options(), 'xTitle', ''),
      textStyle: { fontFamily: CHART_FONT, size: '12px' },
    },
  }));
  protected readonly yAxis = computed<AxisModel>(() => ({
    labels: [...this.yLabels()],
    valueType: 'Category',
    isInversed: true,
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
    title: {
      text: sfOption(this.options(), 'yTitle', ''),
      textStyle: { fontFamily: CHART_FONT, size: '12px' },
    },
  }));

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private viewReady = false;

  constructor() {
    watchSfOptions(this.heatQuery, this.options, HEATMAP_BOUND);
    effect(() => {
      this.matrix();
      this.xLabels();
      this.yLabels();
      this.palette();
      this.cellSettings();
      queueMicrotask(() => this.refreshHeat());
    });
  }

  private refreshHeat(): void {
    const heat = this.heatRef;
    if (!this.viewReady || !heat || heat.isDestroyed) return;
    try {
      heat.refresh();
    } catch {
      /* ยังวาดไม่เสร็จ — รอบถัดไปพอ */
    }
  }

  ngAfterViewInit(): void {
    this.viewReady = true;
    queueMicrotask(() => this.refreshHeat());
    if (typeof ResizeObserver !== 'undefined' && this.hostBox?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.resizeTimer) clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => this.refreshHeat(), 150);
      });
      this.resizeObserver.observe(this.hostBox.nativeElement);
    }
  }

  ngOnDestroy(): void {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }
}
