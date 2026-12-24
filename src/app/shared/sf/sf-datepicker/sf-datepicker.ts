import { ChangeDetectionStrategy, Component, computed, input, output, viewChild } from '@angular/core';
import type { FloatLabelType } from '@syncfusion/ej2-inputs';
import {
  ChangedEventArgs,
  ClearedEventArgs,
  DatePickerComponent,
  DatePickerModel,
  DatePickerModule,
} from '@syncfusion/ej2-angular-calendars';
import { copyDate } from '../sf-model';
import { sfOption, watchSfOptions } from '../sf-options';

export interface SfDatePickerOptions {
  placeholder?: string;
  format?: string;
  min?: Date;
  max?: Date;
  showTodayButton?: boolean;
  showClearButton?: boolean;
  width?: string;
  cssClass?: string;
}

const BOUND = [
  'value',
  'min',
  'max',
  'format',
  'strictMode',
  'enabled',
  'showClearButton',
  'showTodayButton',
  'floatLabelType',
  'placeholder',
  'width',
  'cssClass',
  'change',
  'cleared',
] as const;

/**
 * Adapted from the enterprise-shell date picker. Pages still send and receive
 * `YYYY-MM-DD` (or empty). `options` can override a first-class input.
 */
@Component({
  selector: 'app-sf-datepicker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePickerModule],
  template: `
    <ejs-datepicker
      [value]="resolvedValue()"
      [min]="resolvedMin()"
      [max]="resolvedMax()"
      [format]="resolvedFormat()"
      [strictMode]="resolvedStrict()"
      [enabled]="resolvedEnabled()"
      [showClearButton]="resolvedClear()"
      [showTodayButton]="resolvedToday()"
      [floatLabelType]="resolvedFloat()"
      [placeholder]="resolvedPlaceholder()"
      [width]="resolvedWidth()"
      [cssClass]="resolvedCssClass()"
      (change)="onChange($event)"
      (cleared)="onCleared($event)"
    />
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
      min-width: 0;
    }
  `,
})
export class SfDatePickerComponent {
  /** Accepts either ISO string (YYYY-MM-DD) or Date object */
  readonly value = input<string | Date | null | undefined>(null);
  readonly placeholder = input<string>('วว/ดด/ปปปป');
  readonly format = input('dd/MM/yyyy');
  readonly min = input<Date | null>(null);
  readonly max = input<Date | null>(null);
  readonly strictMode = input(false);
  readonly disabled = input<boolean>(false);
  readonly showClearButton = input(false);
  readonly showTodayButton = input(true);
  readonly floatLabelType = input<FloatLabelType>('Never');
  readonly width = input<string>('100%');
  readonly cssClass = input<string>('');
  readonly options = input<SfDatePickerOptions & Partial<DatePickerModel>>({});

  /** Always emits normalized ISO string YYYY-MM-DD (or '' when cleared) */
  readonly valueChange = output<string>();

  private readonly picker = viewChild(DatePickerComponent);

  constructor() {
    watchSfOptions(this.picker, this.options, BOUND);
  }

  protected readonly dateValue = computed<Date | null>(() => {
    const raw = this.value();
    if (!raw) return null;
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
    const iso = String(raw).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y!, (m ?? 1) - 1, d ?? 1);
  });

  protected readonly resolvedValue = computed(
    () => copyDate(sfOption(this.options(), 'value', this.dateValue())) ?? undefined,
  );
  protected readonly resolvedMin = computed(() => copyDate(sfOption(this.options(), 'min', this.min() ?? undefined)) ?? undefined);
  protected readonly resolvedMax = computed(() => copyDate(sfOption(this.options(), 'max', this.max() ?? undefined)) ?? undefined);
  protected readonly resolvedFormat = computed(() => sfOption(this.options(), 'format', this.format()));
  protected readonly resolvedStrict = computed(() => sfOption(this.options(), 'strictMode', this.strictMode()));
  protected readonly resolvedEnabled = computed(() => {
    if (Object.prototype.hasOwnProperty.call(this.options(), 'enabled') && this.options().enabled !== undefined) {
      return this.options().enabled !== false;
    }
    return !this.disabled();
  });
  protected readonly resolvedClear = computed(() => sfOption(this.options(), 'showClearButton', this.showClearButton()));
  protected readonly resolvedToday = computed(() => sfOption(this.options(), 'showTodayButton', this.showTodayButton()));
  protected readonly resolvedFloat = computed(() => sfOption(this.options(), 'floatLabelType', this.floatLabelType()));
  protected readonly resolvedPlaceholder = computed(() => sfOption(this.options(), 'placeholder', this.placeholder()));
  protected readonly resolvedWidth = computed(() => sfOption(this.options(), 'width', this.width()));
  protected readonly resolvedCssClass = computed(() => sfOption(this.options(), 'cssClass', this.cssClass()));

  protected onChange(event: ChangedEventArgs): void {
    this.options().change?.(event);
    this.valueChange.emit(toIsoDate(event.value));
  }

  protected onCleared(event: ClearedEventArgs): void {
    this.options().cleared?.(event);
    this.valueChange.emit('');
  }
}

function toIsoDate(value: Date | null | undefined): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return '';
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
