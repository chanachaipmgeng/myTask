import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  input,
  output,
} from '@angular/core';
import {
  ColumnModel,
  CriticalPathService,
  DayMarkersService,
  EditService,
  EditSettingsModel,
  EventMarkerModel,
  ExcelExportService,
  FilterService,
  GanttComponent,
  GanttModule,
  LabelSettingsModel,
  ResizeService,
  ScheduleMode,
  SelectionService,
  SortService,
  SplitterSettingsModel,
  TaskFieldsModel,
  TimelineSettingsModel,
  ToolbarItem,
  ToolbarService,
  ViewType,
} from '@syncfusion/ej2-angular-gantt';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';

const ZOOM_FORMAT_FIX: Record<string, string> = {
  'MMM, yy': 'MMM yy',
  'MMM, yyyy': 'MMM yyyy',
  'MMM dd, yyyy': 'dd MMM yyyy',
  'E dd yyyy': 'E dd MMM yyyy',
};

/** Template gantt takes `tasks` and has none of the timeline events pages listen to. */
export interface SfGanttOptions {
  id?: string;
  height?: string;
  viewType?: ViewType;
  /** Manual = แท่งอยู่ตรงวันที่ส่งมา ไม่เลื่อนหนีวันหยุดและไม่คิดวันของใบแม่จากใบลูก · Custom = เลือกทีละแถวด้วย taskFields.manual */
  taskMode?: ScheduleMode;
  renderBaseline?: boolean;
  enableCriticalPath?: boolean;
  allowSorting?: boolean;
  allowFiltering?: boolean;
  allowResizing?: boolean;
  allowExcelExport?: boolean;
  highlightWeekends?: boolean;
  projectStartDate?: Date;
  projectEndDate?: Date;
  /** เส้นบอกวันบนแกนเวลา เช่น「วันนี้」 */
  eventMarkers?: EventMarkerModel[];
  workWeek?: string[];
  treeColumnIndex?: number;
  allowSelection?: boolean;
  enableVirtualization?: boolean;
  gridLines?: 'Both' | 'Horizontal' | 'Vertical' | 'None';
  toolbar?: ToolbarItem[];
  splitterSettings?: SplitterSettingsModel;
  timelineSettings?: TimelineSettingsModel;
  labelSettings?: LabelSettingsModel;
  editSettings?: EditSettingsModel;
  resourceFields?: object;
  motion?: MotionInput;
}

@Component({
  selector: 'app-sf-gantt',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GanttModule, MotionWrapperComponent],
  providers: [
    EditService,
    SelectionService,
    ToolbarService,
    DayMarkersService,
    SortService,
    FilterService,
    ResizeService,
    ExcelExportService,
    CriticalPathService,
  ],
  template: `
    <app-motion-wrapper
      [config]="options().motion"
      variant="fade-up"
      [refreshKey]="data().length"
    >
    <div #hostBox class="sf-gantt-wrap">
      <ejs-gantt
        #ganttRef
        [id]="options().id ?? 'sf-gantt'"
        [dataSource]="data()"
        [resources]="resources()"
        [resourceFields]="options().resourceFields ?? { id: 'resourceId', name: 'resourceName' }"
        [taskFields]="taskFields()"
        [columns]="columns()"
        [viewType]="options().viewType ?? 'ProjectView'"
        [taskMode]="options().taskMode ?? 'Auto'"
        [height]="options().height ?? '520px'"
        [renderBaseline]="options().renderBaseline ?? true"
        [enableCriticalPath]="options().enableCriticalPath ?? false"
        [highlightWeekends]="options().highlightWeekends ?? true"
        [allowSorting]="options().allowSorting ?? true"
        [allowFiltering]="options().allowFiltering ?? false"
        [allowResizing]="options().allowResizing ?? true"
        [allowExcelExport]="options().allowExcelExport ?? true"
        [toolbar]="options().toolbar ?? defaultToolbar"
        [splitterSettings]="options().splitterSettings ?? { position: '36%' }"
        [timelineSettings]="options().timelineSettings ?? {}"
        [labelSettings]="options().labelSettings ?? {}"
        [editSettings]="options().editSettings ?? { allowEditing: false }"
        [projectStartDate]="options().projectStartDate ?? undefined"
        [projectEndDate]="options().projectEndDate ?? undefined"
        [eventMarkers]="options().eventMarkers ?? []"
        [workWeek]="options().workWeek ?? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']"
        [treeColumnIndex]="options().treeColumnIndex ?? 1"
        [allowSelection]="options().allowSelection ?? true"
        [enableVirtualization]="options().enableVirtualization ?? false"
        [gridLines]="options().gridLines ?? 'Horizontal'"
        (created)="onCreated()"
        (dataBound)="onDataBound()"
        (actionComplete)="actionComplete.emit($event)"
        (taskbarEdited)="taskbarEdited.emit($event)"
        (queryTaskbarInfo)="queryTaskbarInfo.emit($event)"
        (rowSelected)="rowSelected.emit($event)"
        (onTaskbarClick)="taskbarClick.emit($event)"
      ></ejs-gantt>
    </div>
    </app-motion-wrapper>
  `,
  styles: `
    :host, .sf-gantt-wrap {
      display: block;
      width: 100%;
      min-width: 0;
    }
  `,
})
export class SfGanttComponent implements AfterViewInit, OnDestroy {
  @ViewChild('ganttRef') private ganttRef?: GanttComponent;
  @ViewChild('hostBox') private hostBox?: ElementRef<HTMLElement>;

  readonly data = input<object[]>([]);
  readonly resources = input<object[]>([]);
  readonly taskFields = input<TaskFieldsModel>({});
  readonly columns = input<ColumnModel[]>([]);
  readonly options = input<SfGanttOptions>({});

  readonly created = output<void>();
  readonly dataBound = output<void>();
  readonly actionComplete = output<any>();
  readonly taskbarEdited = output<any>();
  readonly queryTaskbarInfo = output<any>();
  readonly rowSelected = output<any>();
  readonly taskbarClick = output<any>();

  protected readonly defaultToolbar: ToolbarItem[] = [
    'ZoomIn',
    'ZoomOut',
    'ZoomToFit',
    'ExpandAll',
    'CollapseAll',
    'ExcelExport',
  ];

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;
  /** The width the chart was last drawn for; undefined until the first measurement. */
  private drawnWidth?: number;
  private restoreScroll: { left: number; top: number } | null = null;

  private chartScroller(): HTMLElement | null {
    return this.hostBox?.nativeElement.querySelector<HTMLElement>('.e-chart-scroll-container') ?? null;
  }

  /** ระดับซูมมาตรฐานใช้รูปแบบวันแบบอเมริกัน (「ธ.ค. 15, 2026」) — เรียงเป็น วัน เดือน ปี ให้ตรงกับทั้งแอป */
  protected onCreated(): void {
    const gantt = this.ganttRef;
    if (gantt && !gantt.isDestroyed) {
      const fix = (format?: string) =>
        format ? (ZOOM_FORMAT_FIX[format] ?? format) : format;
      gantt.zoomingLevels = gantt.zoomingLevels.map((level) => ({
        ...level,
        topTier: { ...level.topTier, format: fix(level.topTier?.format) },
        bottomTier: { ...level.bottomTier, format: fix(level.bottomTier?.format) },
      }));
    }
    this.created.emit();
  }

  protected onDataBound(): void {
    const restore = this.restoreScroll;
    this.restoreScroll = null;
    if (restore && this.ganttRef && !this.ganttRef.isDestroyed) {
      this.ganttRef.updateChartScrollOffset(restore.left, restore.top);
    }
    this.dataBound.emit();
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined' && this.hostBox?.nativeElement) {
      this.resizeObserver = new ResizeObserver(([entry]) => {
        // The box also grows from empty to the chart's height when the chart first draws itself. Drawing
        // again for that threw away a drag made in the first second, so only a new width counts.
        const width = Math.round(entry.contentRect.width);
        const known = this.drawnWidth;
        this.drawnWidth = width;
        if (known === undefined || known === width) return;
        if (this.resizeTimer) clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => {
          const gantt = this.ganttRef;
          if (!gantt || gantt.isDestroyed) return;
          // refresh() วาดใหม่จากขอบซ้าย — จำตำแหน่งที่ผู้ใช้เลื่อนไว้แล้วคืนหลังวาดเสร็จ
          const scroller = this.chartScroller();
          this.restoreScroll = scroller ? { left: scroller.scrollLeft, top: scroller.scrollTop } : null;
          gantt.refresh();
        }, 180);
      });
      this.resizeObserver.observe(this.hostBox.nativeElement);
    }
  }

  ngOnDestroy(): void {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }

  instance(): GanttComponent | undefined {
    return this.ganttRef;
  }
}
