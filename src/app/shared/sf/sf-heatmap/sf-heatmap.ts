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
} from '@angular/core';
import {
  AdaptorService,
  HeatMapComponent,
  HeatMapModule,
  ICellClickEventArgs,
  LegendService,
  TooltipService,
} from '@syncfusion/ej2-angular-heatmap';
import type { AxisModel, CellSettingsModel, DataModel, LegendSettingsModel, PaletteSettingsModel } from '@syncfusion/ej2-heatmap';
import { ThemeService } from '../../../core/theme.service';

export interface SfHeatmapCell {
  x: string;
  y: string;
  value: number;
}

export interface SfHeatmapOptions {
  height?: string;
  xTitle?: string;
  yTitle?: string;
}

const INDEX_PALETTE: PaletteSettingsModel = {
  type: 'Gradient',
  emptyPointColor: 'rgba(148, 163, 184, 0.16)',
  palette: [
    { value: 0, color: '#f43f5e', label: 'ต่ำ' },
    { value: 65, color: '#f59e0b', label: 'ต้องเร่ง' },
    { value: 80, color: '#0ea5e9', label: 'ผ่านเป้า' },
    { value: 100, color: '#10b981', label: 'ดีเยี่ยม' },
  ],
};

/** Same 4 project tones, snapped to event counts (0 = empty, not a score). */
const ACTIVITY_PALETTE: PaletteSettingsModel = {
  type: 'Fixed',
  emptyPointColor: 'rgba(148, 163, 184, 0.16)',
  palette: [
    { value: 0, color: 'rgba(148, 163, 184, 0.22)', label: 'ไม่มี' },
    { value: 1, color: '#f43f5e', label: 'น้อย' },
    { value: 2, color: '#f59e0b', label: 'ปานกลาง' },
    { value: 4, color: '#0ea5e9', label: 'บ่อย' },
    { value: 7, color: '#10b981', label: 'หนาแน่น' },
  ],
};

@Component({
  selector: 'app-sf-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HeatMapModule],
  providers: [LegendService, TooltipService, AdaptorService],
  template: `
    <div #hostBox class="sf-heatmap-wrap">
      <ejs-heatmap
        #heatRef
        style="display: block; width: 100%"
        [style.height]="resolvedHeight()"
        [theme]="theme.sfTheme()"
        backgroundColor="transparent"
        [dataSource]="matrix()"
        [dataSourceSettings]="dataSettings"
        [xAxis]="xAxis()"
        [yAxis]="yAxis()"
        [paletteSettings]="paletteSettings()"
        [legendSettings]="legend"
        [cellSettings]="cellSettings()"
        [tooltipSettings]="tooltipSettings"
        [showTooltip]="true"
        [allowSelection]="false"
        (cellClick)="cellClick.emit($event)"
      ></ejs-heatmap>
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

  readonly cells = input<readonly SfHeatmapCell[]>([]);
  readonly xLabels = input<readonly string[]>([]);
  readonly yLabels = input<readonly string[]>([]);
  readonly options = input<SfHeatmapOptions>({});
  /** `index` = คะแนน 0–100 · `activity` = จำนวนเหตุการณ์ Git */
  readonly paletteMode = input<'index' | 'activity'>('index');
  readonly showLabels = input(true);
  readonly valueFormat = input('N1');
  /** คลิกเซลล์ → drill ไป Person Workspace */
  readonly cellClick = output<ICellClickEventArgs>();

  protected readonly paletteSettings = computed(() =>
    this.paletteMode() === 'activity' ? ACTIVITY_PALETTE : INDEX_PALETTE,
  );
  protected readonly cellSettings = computed<CellSettingsModel>(() => ({
    showLabel: this.showLabels(),
    format: this.valueFormat(),
    border: { width: 2, color: 'transparent' },
    textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '11px' },
  }));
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
    textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' },
  };
  protected readonly tooltipSettings = {
    textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' },
  };

  protected readonly matrix = computed(() =>
    this.cells().map((cell) => ({ x: cell.x, y: cell.y, value: cell.value })),
  );
  protected readonly resolvedHeight = computed(() => this.options().height ?? '360px');
  protected readonly xAxis = computed<AxisModel>(() => ({
    labels: [...this.xLabels()],
    valueType: 'Category',
    labelRotation: this.xLabels().length > 6 ? -35 : 0,
    labelIntersectAction: 'Rotate45',
    textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' },
    title: {
      text: this.options().xTitle ?? '',
      textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' },
    },
  }));
  protected readonly yAxis = computed<AxisModel>(() => ({
    labels: [...this.yLabels()],
    valueType: 'Category',
    isInversed: true,
    textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' },
    title: {
      text: this.options().yTitle ?? '',
      textStyle: { fontFamily: 'Sarabun, Tahoma, sans-serif', size: '12px' },
    },
  }));

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  private viewReady = false;

  constructor() {
    effect(() => {
      this.matrix();
      this.xLabels();
      this.yLabels();
      this.paletteSettings();
      this.cellSettings();
      this.theme.sfTheme();
      queueMicrotask(() => this.refreshHeat());
    });
  }

  private refreshHeat(): void {
    const heat = this.heatRef;
    if (!this.viewReady || !heat || heat.isDestroyed) return;
    try {
      heat.refresh();
    } catch {
      // Syncfusion refresh can run before its chart modules finish constructing.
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
