import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  input,
  output,
  viewChild,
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
  GanttModel,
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
import { sfOption, watchSfOptions } from '../sf-options';

const GANTT_BOUND = [
  'id',
  'dataSource',
  'resources',
  'resourceFields',
  'taskFields',
  'columns',
  'viewType',
  'taskMode',
  'height',
  'renderBaseline',
  'enableCriticalPath',
  'highlightWeekends',
  'allowSorting',
  'allowFiltering',
  'allowResizing',
  'allowExcelExport',
  'toolbar',
  'splitterSettings',
  'timelineSettings',
  'labelSettings',
  'editSettings',
  'projectStartDate',
  'projectEndDate',
  'eventMarkers',
  'workWeek',
  'treeColumnIndex',
  'allowSelection',
  'enableVirtualization',
  'gridLines',
  'motion',
] as const;

const ZOOM_FORMAT_FIX: Record<string, string> = {
  'MMM, yy': 'MMM yy',
  'MMM, yyyy': 'MMM yyyy',
  'MMM dd, yyyy': 'dd MMM yyyy',
  'E dd yyyy': 'E dd MMM yyyy',
};

/**
 * Adapted from the enterprise-shell gantt. Pages still bind `data`, `taskFields`,
 * `columns`, and `resources`, and listen to `created`, `dataBound`, `actionComplete`,
 * `rowSelected`, and `taskbarClick`. Template `tasks` is not the Scorecard contract.
 */
export interface SfGanttOptions extends Partial<GanttModel> {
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
        [id]="sfOption(options(), 'id', 'sf-gantt')"
        [dataSource]="data()"
        [resources]="resources()"
        [resourceFields]="sfOption(options(), 'resourceFields', { id: 'resourceId', name: 'resourceName' })"
        [taskFields]="taskFields()"
        [columns]="columns()"
        [viewType]="sfOption(options(), 'viewType', 'ProjectView')"
        [taskMode]="sfOption(options(), 'taskMode', 'Auto')"
        [height]="sfOption(options(), 'height', '520px')"
        [renderBaseline]="sfOption(options(), 'renderBaseline', true)"
        [enableCriticalPath]="sfOption(options(), 'enableCriticalPath', false)"
        [highlightWeekends]="sfOption(options(), 'highlightWeekends', true)"
        [allowSorting]="sfOption(options(), 'allowSorting', true)"
        [allowFiltering]="sfOption(options(), 'allowFiltering', false)"
        [allowResizing]="sfOption(options(), 'allowResizing', true)"
        [allowExcelExport]="sfOption(options(), 'allowExcelExport', true)"
        [toolbar]="sfOption(options(), 'toolbar', defaultToolbar)"
        [splitterSettings]="sfOption(options(), 'splitterSettings', { position: '36%' })"
        [timelineSettings]="sfOption(options(), 'timelineSettings', {})"
        [labelSettings]="sfOption(options(), 'labelSettings', {})"
        [editSettings]="sfOption(options(), 'editSettings', { allowEditing: false })"
        [projectStartDate]="sfOption(options(), 'projectStartDate', undefined)"
        [projectEndDate]="sfOption(options(), 'projectEndDate', undefined)"
        [eventMarkers]="sfOption(options(), 'eventMarkers', [])"
        [workWeek]="sfOption(options(), 'workWeek', ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])"
        [treeColumnIndex]="sfOption(options(), 'treeColumnIndex', 1)"
        [allowSelection]="sfOption(options(), 'allowSelection', true)"
        [enableVirtualization]="sfOption(options(), 'enableVirtualization', false)"
        [gridLines]="sfOption(options(), 'gridLines', 'Horizontal')"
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
  private readonly ganttQuery = viewChild<GanttComponent>('ganttRef');
  protected readonly sfOption = sfOption;

  readonly data = input<object[]>([]);
  readonly resources = input<object[]>([]);
  readonly taskFields = input<TaskFieldsModel>({});
  readonly columns = input<ColumnModel[]>([]);
  readonly options = input<SfGanttOptions>({});

  constructor() {
    watchSfOptions(this.ganttQuery, this.options, GANTT_BOUND);
  }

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
