import { NgTemplateOutlet } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  TemplateRef,
  ViewChild,
  input,
  output,
  viewChild,
} from '@angular/core';
import {
  ActionEventArgs,
  AgendaService,
  CellClickEventArgs,
  DayService,
  EventClickArgs,
  EventRenderedArgs,
  EventSettingsModel,
  GroupModel,
  MonthService,
  NavigatingEventArgs,
  PopupOpenEventArgs,
  RenderCellEventArgs,
  ScheduleComponent,
  ScheduleModel,
  ScheduleModule,
  TimelineMonthService,
  TimelineViewsService,
  View,
  WeekService,
  WorkWeekService,
} from '@syncfusion/ej2-angular-schedule';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { sfOption, watchSfOptions } from '../sf-options';

const SCHEDULE_BOUND = [
  'id',
  'cssClass',
  'width',
  'height',
  'selectedDate',
  'currentView',
  'views',
  'firstDayOfWeek',
  'rowAutoHeight',
  'readonly',
  'allowDragAndDrop',
  'allowResizing',
  'showQuickInfo',
  'group',
  'eventSettings',
  'motion',
] as const;

export interface SfScheduleResource {
  field: string;
  title: string;
  name: string;
  dataSource: object[];
  textField: string;
  idField: string;
  colorField?: string;
}

/**
 * Adapted from the enterprise-shell schedule. Pages still bind `eventSettings`,
 * `eventTemplate`, `tooltipTemplate`, `resources`, and listen to `created`,
 * `actionBegin`, `actionComplete`, `dataBound`, and `navigating`. Default view
 * stays `TimelineMonth`. Spinner hides on `actionComplete` and `dataBound`.
 */
export interface SfScheduleOptions extends Partial<ScheduleModel> {
  id?: string;
  cssClass?: string;
  height?: string;
  currentView?: View;
  views?: View[];
  firstDayOfWeek?: number;
  rowAutoHeight?: boolean;
  readonly?: boolean;
  /**
   * Syncfusion's own default is true. Leave unset so /team/schedule stays as it is today.
   * That page sets `readonly: true`, which still blocks moving events.
   */
  allowDragAndDrop?: boolean;
  /** Syncfusion's own default is true. Leave unset to keep the current schedule. */
  allowResizing?: boolean;
  showQuickInfo?: boolean;
  group?: GroupModel;
  motion?: MotionInput;
}

@Component({
  selector: 'app-sf-schedule',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, ScheduleModule, MotionWrapperComponent],
  providers: [
    DayService,
    WeekService,
    WorkWeekService,
    MonthService,
    TimelineViewsService,
    TimelineMonthService,
    AgendaService,
  ],
  template: `
    <app-motion-wrapper [config]="options().motion" variant="fade-up">
    <div #hostBox class="sf-schedule-wrap">
      <ejs-schedule
        #scheduleRef
        [id]="sfOption(options(), 'id', 'sf-schedule')"
        [cssClass]="sfOption(options(), 'cssClass', '')"
        width="100%"
        [height]="sfOption(options(), 'height', '520px')"
        [selectedDate]="selectedDate()"
        [currentView]="sfOption(options(), 'currentView', 'TimelineMonth')"
        [views]="sfOption(options(), 'views', defaultViews)"
        [firstDayOfWeek]="sfOption(options(), 'firstDayOfWeek', 1)"
        [rowAutoHeight]="sfOption(options(), 'rowAutoHeight', true)"
        [readonly]="sfOption(options(), 'readonly', true)"
        [allowDragAndDrop]="sfOption(options(), 'allowDragAndDrop', true)"
        [allowResizing]="sfOption(options(), 'allowResizing', true)"
        [showQuickInfo]="sfOption(options(), 'showQuickInfo', true)"
        [group]="resources().length > 0 ? (sfOption(options(), 'group', { resources: [] })) : { resources: [] }"
        [eventSettings]="eventSettings()"
        (created)="created.emit()"
        (actionBegin)="actionBegin.emit($event)"
        (actionComplete)="handleActionComplete($event)"
        (cellClick)="cellClick.emit($event)"
        (dataBound)="handleDataBound()"
        (eventClick)="eventClick.emit($event)"
        (eventRendered)="eventRendered.emit($event)"
        (navigating)="navigating.emit($event)"
        (popupOpen)="popupOpen.emit($event)"
        (renderCell)="renderCell.emit($event)"
      >
        <e-resources>
          @for (res of resources(); track res.name) {
            <e-resource
              [field]="res.field"
              [title]="res.title"
              [name]="res.name"
              [dataSource]="res.dataSource"
              [textField]="res.textField"
              [idField]="res.idField"
              [colorField]="res.colorField ?? 'Color'"
            ></e-resource>
          }
        </e-resources>
        @if (eventTemplate(); as evtTpl) {
          <ng-template #eventSettingsTemplate let-data>
            <ng-container *ngTemplateOutlet="evtTpl; context: { $implicit: data }"></ng-container>
          </ng-template>
        }
        @if (tooltipTemplate(); as tipTpl) {
          <ng-template #eventSettingsTooltipTemplate let-data>
            <ng-container *ngTemplateOutlet="tipTpl; context: { $implicit: data }"></ng-container>
          </ng-template>
        }
      </ejs-schedule>
    </div>
    </app-motion-wrapper>
  `,
  styles: `
    :host, .sf-schedule-wrap {
      display: block;
      width: 100%;
      min-width: 0;
    }
  `,
})
export class SfScheduleComponent implements AfterViewInit, OnDestroy {
  @ViewChild('scheduleRef') private scheduleRef?: ScheduleComponent;
  @ViewChild('hostBox') private hostBox?: ElementRef<HTMLElement>;
  private readonly scheduleQuery = viewChild<ScheduleComponent>('scheduleRef');
  protected readonly sfOption = sfOption;

  readonly selectedDate = input<Date>(new Date());
  readonly eventSettings = input<EventSettingsModel>({});
  readonly resources = input<SfScheduleResource[]>([]);
  readonly eventTemplate = input<TemplateRef<{ $implicit: any }> | null>(null);
  readonly tooltipTemplate = input<TemplateRef<{ $implicit: any }> | null>(null);
  readonly options = input<SfScheduleOptions>({});

  constructor() {
    watchSfOptions(this.scheduleQuery, this.options, SCHEDULE_BOUND);
  }

  readonly created = output<void>();
  readonly actionBegin = output<ActionEventArgs>();
  readonly actionComplete = output<ActionEventArgs>();
  readonly cellClick = output<CellClickEventArgs>();
  readonly dataBound = output<void>();
  readonly eventClick = output<EventClickArgs>();
  readonly eventRendered = output<EventRenderedArgs>();
  readonly navigating = output<NavigatingEventArgs>();
  readonly popupOpen = output<PopupOpenEventArgs>();
  readonly renderCell = output<RenderCellEventArgs>();

  protected handleActionComplete(args: ActionEventArgs): void {
    try {
      this.scheduleRef?.hideSpinner();
    } catch {
      // ignore
    }
    this.actionComplete.emit(args);
  }

  protected handleDataBound(): void {
    try {
      this.scheduleRef?.hideSpinner();
    } catch {
      // ignore
    }
    this.dataBound.emit();
  }

  hideSpinner(): void {
    try {
      this.scheduleRef?.hideSpinner();
    } catch {
      // ignore
    }
  }

  protected readonly defaultViews: View[] = [
    'Day',
    'Week',
    'WorkWeek',
    'TimelineDay',
    'TimelineWeek',
    'TimelineMonth',
    'Agenda',
  ];

  private resizeObserver?: ResizeObserver;
  private resizeTimer?: ReturnType<typeof setTimeout>;

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined' && this.hostBox?.nativeElement) {
      // Width only: a schedule with an automatic height changes height whenever it is laid out, so laying it out
      // for that would never end. A new `height` option is laid out by Syncfusion itself.
      let width = -1;
      this.resizeObserver = new ResizeObserver(([entry]) => {
        if (entry.contentRect.width === width) return;
        width = entry.contentRect.width;
        if (this.resizeTimer) clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => {
          try {
            if (this.scheduleRef && !this.scheduleRef.isDestroyed) {
              this.scheduleRef.refreshLayout();
            }
          } catch {
            // ignore transient Syncfusion layout refresh during asidebar resize
          }
        }, 180);
      });
      this.resizeObserver.observe(this.hostBox.nativeElement);
    }
  }

  ngOnDestroy(): void {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
  }

  instance(): ScheduleComponent | undefined {
    return this.scheduleRef;
  }
}
