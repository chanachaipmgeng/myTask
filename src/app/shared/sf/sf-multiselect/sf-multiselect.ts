import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal } from '@angular/core';
import {
  CheckBoxSelectionService,
  FieldSettingsModel,
  MultiSelectChangeEventArgs,
  MultiSelectModule,
  visualMode,
} from '@syncfusion/ej2-angular-dropdowns';

export interface SfMultiSelectOptions {
  placeholder?: string;
  mode?: visualMode;
  allowFiltering?: boolean;
  showSelectAll?: boolean;
  showDropDownIcon?: boolean;
  filterBarPlaceholder?: string;
  /** false = ส่งค่าทุกครั้งที่ติ๊ก (ใช้กับตัวกรอง) · true = ส่งเมื่อปิดรายการ */
  changeOnBlur?: boolean;
  width?: string;
  cssClass?: string;
}

@Component({
  selector: 'app-sf-multiselect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MultiSelectModule],
  providers: [CheckBoxSelectionService],
  template: `
    <ejs-multiselect
      [dataSource]="items()"
      [fields]="fields()"
      [value]="shown()"
      [enabled]="!disabled()"
      [placeholder]="options().placeholder ?? placeholder()"
      [mode]="options().mode ?? 'Box'"
      [allowFiltering]="options().allowFiltering ?? true"
      [filterBarPlaceholder]="options().filterBarPlaceholder ?? 'ค้นหา...'"
      [changeOnBlur]="options().changeOnBlur ?? true"
      [showSelectAll]="options().showSelectAll ?? false"
      [showDropDownIcon]="options().showDropDownIcon ?? true"
      [width]="options().width ?? width()"
      [cssClass]="options().cssClass ?? cssClass()"
      [htmlAttributes]="htmlAttributes()"
      (created)="rendered.set(true)"
      (change)="onChange($event)"
    ></ejs-multiselect>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
  `,
})
export class SfMultiSelectComponent {
  readonly items = input<object[] | string[]>([]);
  readonly fields = input<FieldSettingsModel>({ text: 'text', value: 'value' });
  readonly value = input<string[]>([]);
  readonly placeholder = input<string>('เลือกได้หลายรายการ...');
  readonly disabled = input<boolean>(false);
  readonly width = input<string>('100%');
  readonly cssClass = input<string>('');
  /** Name read by screen readers; falls back to the placeholder. */
  readonly ariaLabel = input<string>('');
  readonly options = input<SfMultiSelectOptions>({});

  readonly valueChange = output<string[]>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly rendered = signal(false);
  /**
   * The value, passed on only when it holds something else. A new array with the same items would put back
   * a choice the user has just taken off, since `change` comes only when they leave the field.
   */
  protected readonly shown = computed(() => this.value(), {
    equal: (a, b) => a === b || (a?.length === b?.length && !!a?.every((item, i) => item === b[i])),
  });
  private readonly accessibleName = computed(
    () => this.ariaLabel() || this.options().placeholder || this.placeholder(),
  );
  protected readonly htmlAttributes = computed<Record<string, string>>(() => ({
    'aria-label': this.accessibleName(),
  }));

  constructor() {
    // Box mode renders the selected chips as an unnamed role="listbox"; give it the field's name.
    effect(() => {
      if (!this.rendered()) return;
      const name = this.accessibleName();
      this.host.nativeElement
        .querySelector('.e-chips-collection')
        ?.setAttribute('aria-label', name + ' (รายการที่เลือก)');
    });
  }

  protected onChange(event: MultiSelectChangeEventArgs): void {
    const val = Array.isArray(event.value) ? event.value.map(String) : [];
    this.valueChange.emit(val);
  }
}
