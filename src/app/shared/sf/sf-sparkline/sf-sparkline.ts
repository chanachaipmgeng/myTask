import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  ViewChild,
  computed,
  effect,
  inject,
  input,
} from '@angular/core';
import {
  SparklineComponent,
  SparklineModule,
  SparklineTooltipService,
  SparklineType,
} from '@syncfusion/ej2-angular-charts';
import { ThemeService } from '../../../core/theme.service';

export type SfSparklineType = SparklineType;
export type SfSparklinePoint = { x: string | number; y: number };
export type SfSparklineData = readonly number[] | readonly SfSparklinePoint[];

let nextSparklineId = 1;

@Component({
  selector: 'app-sf-sparkline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SparklineModule],
  providers: [SparklineTooltipService],
  template: `
    <div #host class="sf-sparkline">
      @if (points().length) {
        <ejs-sparkline
          #spark
          [id]="resolvedId()"
          [dataSource]="points()"
          [type]="type()"
          [valueType]="resolvedValueType()"
          xName="x"
          yName="y"
          [height]="height()"
          [width]="widthPx"
          [theme]="theme.sfTheme()"
          [fill]="fill()"
          [lineWidth]="lineWidth()"
          [tooltipSettings]="tooltipSettings()"
        ></ejs-sparkline>
      }
    </div>
  `,
  styles: `
    :host,
    .sf-sparkline {
      display: block;
      width: 100%;
      min-width: 0;
    }
  `,
})
export class SfSparklineComponent implements AfterViewInit {
  protected readonly theme = inject(ThemeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly autoId = `sf-spark-${nextSparklineId++}`;
  private destroyed = false;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  @ViewChild('host') private host?: ElementRef<HTMLElement>;
  @ViewChild('spark') private spark?: SparklineComponent;

  readonly id = input('');
  readonly data = input<SfSparklineData>([]);
  readonly type = input<SfSparklineType>('Line');
  /** Empty string picks Category when any x is text, otherwise Numeric. */
  readonly valueType = input<'Numeric' | 'Category' | ''>('');
  readonly height = input('44px');
  readonly fill = input('#4c68e5');
  readonly lineWidth = input(2);
  readonly tooltip = input(true);

  protected widthPx = '100%';

  protected readonly points = computed<SfSparklinePoint[]>(() => {
    const raw = this.data();
    if (!raw.length) return [];
    if (typeof raw[0] === 'number') {
      return (raw as readonly number[]).map((y, index) => ({ x: index + 1, y }));
    }
    return [...(raw as readonly SfSparklinePoint[])];
  });

  protected readonly resolvedId = computed(() => this.id() || this.autoId);

  protected readonly resolvedValueType = computed<'Numeric' | 'Category'>(() => {
    const explicit = this.valueType();
    if (explicit) return explicit;
    return this.points().some((point) => typeof point.x === 'string') ? 'Category' : 'Numeric';
  });

  protected readonly tooltipSettings = computed(() =>
    this.tooltip()
      ? { visible: true, format: '${x} : ${y}' }
      : { visible: false },
  );

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      if (this.refreshTimer !== null) {
        clearTimeout(this.refreshTimer);
        this.refreshTimer = null;
      }
    });
    effect(() => {
      this.points();
      this.type();
      this.fill();
      this.lineWidth();
      this.height();
      this.resolvedValueType();
      this.theme.sfTheme();
      this.queueRefresh();
    });
  }

  ngAfterViewInit(): void {
    this.queueRefresh();
    if (typeof ResizeObserver === 'undefined' || !this.host?.nativeElement) return;
    const observer = new ResizeObserver(() => this.queueRefresh());
    observer.observe(this.host.nativeElement);
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  private queueRefresh(): void {
    if (this.destroyed) return;
    if (this.refreshTimer !== null) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refresh();
    }, 90);
  }

  private refresh(): void {
    if (this.destroyed || !this.points().length) return;
    const host = this.host?.nativeElement;
    const spark = this.spark;
    if (!host || !spark || spark.isDestroyed) return;
    const width = Math.max(80, Math.floor(host.clientWidth));
    this.widthPx = `${width}px`;
    spark.width = this.widthPx;
    spark.height = this.height();
    spark.refresh();
  }
}
