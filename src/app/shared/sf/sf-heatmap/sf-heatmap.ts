import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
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
import { CHART_FONT, CHART_HEIGHT, resolveChartHeight } from '../chart-template';

export interface SfHeatmapCell {
  x: string;
  y: string;
  value: number;
}

export interface SfHeatmapOptions {
  height?: string;
  xTitle?: string;
  yTitle?: string;
  /** index = ดัชนีคะแนน · activity = ความหนาแน่นกิจกรรม (สี 4 ช่วงชุดเดียวกัน) */
  variant?: 'index' | 'activity';
  showLabel?: boolean;
  /** ความกว้างขั้นต่ำเมื่อคอลัมน์เยอะ เช่น ปฏิทินรายสัปดาห์ */
  minWidth?: string;
}

const HEAT_STOPS = [
  { value: 0, color: '#f43f5e' },
  { value: 65, color: '#f59e0b' },
  { value: 80, color: '#0ea5e9' },
  { value: 100, color: '#10b981' },
] as const;

function heatPalette(labels: readonly string[], emptyPointColor: string): PaletteSettingsModel {
  return {
    type: 'Gradient',
    emptyPointColor,
    palette: HEAT_STOPS.map((stop, index) => ({ ...stop, label: labels[index] })),
  };
}

@Component({
  selector: 'app-sf-heatmap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HeatMapModule],
  providers: [LegendService, TooltipService, AdaptorService],
  template: `
    <div #hostBox class="sf-heatmap-wrap" [style.min-width]="options().minWidth ?? null">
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

  readonly cells = input<readonly SfHeatmapCell[]>([]);
  readonly xLabels = input<readonly string[]>([]);
  readonly yLabels = input<readonly string[]>([]);
  readonly options = input<SfHeatmapOptions>({});
  /** คลิกเซลล์ → drill ไป Person Workspace */
  readonly cellClick = output<ICellClickEventArgs>();

  protected readonly palette = computed(() => {
    const empty = this.theme.isDark() ? 'rgba(148, 163, 184, 0.18)' : 'rgba(100, 116, 139, 0.12)';
    const labels =
      this.options().variant === 'activity'
        ? (['น้อย', 'ปานกลาง', 'ค่อนข้างมาก', 'หนาแน่น'] as const)
        : (['ต่ำ', 'ต้องเร่ง', 'ผ่านเป้า', 'ดีเยี่ยม'] as const);
    return heatPalette(labels, empty);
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
  protected readonly cellSettings = computed<CellSettingsModel>(() => {
    const activity = this.options().variant === 'activity';
    return {
      showLabel: this.options().showLabel ?? !activity,
      format: activity ? '' : 'N1',
      border: {
        width: 2,
        radius: 4,
        color: this.theme.isDark() ? '#0c0f1c' : '#ffffff',
      },
      textStyle: { fontFamily: CHART_FONT, size: '11px' },
    };
  });
  protected readonly tooltipSettings = {
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
  };

  protected readonly matrix = computed(() =>
    this.cells().map((cell) => ({ x: cell.x, y: cell.y, value: cell.value })),
  );
  protected readonly resolvedHeight = computed(() => resolveChartHeight(this.options().height, CHART_HEIGHT));
  protected readonly xAxis = computed<AxisModel>(() => ({
    labels: [...this.xLabels()],
    valueType: 'Category',
    labelRotation: this.xLabels().length > 18 ? -90 : this.xLabels().length > 6 ? -45 : 0,
    labelIntersectAction: 'Rotate45',
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
    title: {
      text: this.options().xTitle ?? '',
      textStyle: { fontFamily: CHART_FONT, size: '12px' },
    },
  }));
  protected readonly yAxis = computed<AxisModel>(() => ({
    labels: [...this.yLabels()],
    valueType: 'Category',
    isInversed: true,
    textStyle: { fontFamily: CHART_FONT, size: '12px' },
    title: {
      text: this.options().yTitle ?? '',
      textStyle: { fontFamily: CHART_FONT, size: '12px' },
    },
  }));

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined' && this.hostBox?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.resizeTimer) clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => {
          const heat = this.heatRef;
          if (!heat || heat.isDestroyed) return;
          try {
            heat.refresh();
          } catch {
            /* ยังวาดไม่เสร็จ — รอบถัดไปพอ */
          }
        }, 150);
      });
      this.resizeObserver.observe(this.hostBox.nativeElement);
    }
  }

  ngOnDestroy(): void {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }
}
