import { ChangeDetectionStrategy, Component, computed, input, output, viewChild } from '@angular/core';
import {
  CalendarComponent,
  CalendarModel,
  CalendarModule,
  ChangedEventArgs,
} from '@syncfusion/ej2-angular-calendars';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { copyDate } from '../sf-model';
import { sfOption, watchSfOptions } from '../sf-options';

export interface SfCalendarOptions {
  firstDayOfWeek?: number;
  showTodayButton?: boolean;
  weekNumber?: boolean;
  min?: Date;
  max?: Date;
  motion?: MotionInput;
}

const BOUND = ['value', 'min', 'max', 'firstDayOfWeek', 'weekNumber', 'showTodayButton', 'change'] as const;

/**
 * Adapted from the enterprise-shell calendar. `dateChange` still emits
 * `ChangedEventArgs`. `valueChange` is also available for Date | null.
 */
@Component({
  selector: 'app-sf-calendar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CalendarModule, MotionWrapperComponent],
  template: `
    <app-motion-wrapper [config]="options().motion" variant="scale-glass">
      <ejs-calendar
        [value]="resolvedValue()"
        [firstDayOfWeek]="resolvedFirstDay()"
        [showTodayButton]="resolvedToday()"
        [weekNumber]="resolvedWeekNumber()"
        [min]="resolvedMin()"
        [max]="resolvedMax()"
        (change)="onChange($event)"
      ></ejs-calendar>
    </app-motion-wrapper>
  `,
})
export class SfCalendarComponent {
  readonly value = input<Date>(new Date());
  readonly options = input<SfCalendarOptions & Partial<CalendarModel>>({});

  readonly dateChange = output<ChangedEventArgs>();
  readonly valueChange = output<Date | null>();

  private readonly calendar = viewChild(CalendarComponent);

  constructor() {
    watchSfOptions(this.calendar, this.options, BOUND);
  }

  protected readonly resolvedValue = computed(() => copyDate(sfOption(this.options(), 'value', this.value())) ?? this.value());
  protected readonly resolvedFirstDay = computed(() => sfOption(this.options(), 'firstDayOfWeek', 1));
  protected readonly resolvedToday = computed(() => sfOption(this.options(), 'showTodayButton', true));
  protected readonly resolvedWeekNumber = computed(() => sfOption(this.options(), 'weekNumber', false));
  protected readonly resolvedMin = computed(() => copyDate(sfOption(this.options(), 'min', this.options().min)) ?? undefined);
  protected readonly resolvedMax = computed(() => copyDate(sfOption(this.options(), 'max', this.options().max)) ?? undefined);

  protected onChange(event: ChangedEventArgs): void {
    this.options().change?.(event);
    this.dateChange.emit(event);
    this.valueChange.emit(event.value ?? null);
  }
}
