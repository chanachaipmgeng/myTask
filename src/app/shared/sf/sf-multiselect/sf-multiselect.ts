import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import {
  CheckBoxSelectionService,
  FieldSettingsModel,
  MultiSelectChangeEventArgs,
  MultiSelectComponent,
  MultiSelectModule,
  type MultiSelectModel,
  visualMode,
} from '@syncfusion/ej2-angular-dropdowns';
import { applySfModel, sfFields, sfModelExtra, sfOption, sfStringList } from '../sf-options';

export interface SfMultiSelectOptions extends Partial<MultiSelectModel> {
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
  groupBy?: string;
}

const BOUND = [
  'dataSource',
  'fields',
  'value',
  'enabled',
  'placeholder',
  'mode',
  'allowFiltering',
  'filterBarPlaceholder',
  'changeOnBlur',
  'showSelectAll',
  'showDropDownIcon',
  'width',
  'cssClass',
  'groupBy',
] as const;

/** Adapted from the enterprise-shell multiselect. Keeps aria names and the stable value guard. */
@Component({
  selector: 'app-sf-multiselect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MultiSelectModule],
  providers: [CheckBoxSelectionService],
  template: `
    <ejs-multiselect
      [dataSource]="view().dataSource"
      [fields]="view().fields"
      [value]="shown()"
      [enabled]="view().enabled"
      [placeholder]="view().placeholder"
      [mode]="view().mode"
      [allowFiltering]="view().allowFiltering"
      [filterBarPlaceholder]="view().filterBarPlaceholder"
      [changeOnBlur]="view().changeOnBlur"
      [showSelectAll]="view().showSelectAll"
      [showDropDownIcon]="view().showDropDownIcon"
      [width]="view().width"
      [cssClass]="view().cssClass"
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
  private readonly control = viewChild(MultiSelectComponent);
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

  protected readonly view = computed(() => {
    const options = this.options();
    const pick = <T>(key: string, fallback: T): T => sfOption(options, key, fallback);
    return {
      dataSource: pick('dataSource', this.items()),
      fields: sfFields(this.fields(), options),
      enabled: pick('enabled', !this.disabled()),
      placeholder: pick('placeholder', this.placeholder()),
      mode: pick('mode', 'Box' as visualMode),
      allowFiltering: pick('allowFiltering', true),
      filterBarPlaceholder: pick('filterBarPlaceholder', 'ค้นหา...'),
      changeOnBlur: pick('changeOnBlur', true),
      showSelectAll: pick('showSelectAll', false),
      showDropDownIcon: pick('showDropDownIcon', true),
      width: pick('width', this.width()),
      cssClass: pick('cssClass', this.cssClass()),
    };
  });

  constructor() {
    effect(() => {
      applySfModel(this.control(), sfModelExtra(this.options(), BOUND));
    });
    effect(() => {
      if (!this.rendered()) return;
      const name = this.accessibleName();
      this.host.nativeElement
        .querySelector('.e-chips-collection')
        ?.setAttribute('aria-label', name + ' (รายการที่เลือก)');
    });
  }

  protected onChange(event: MultiSelectChangeEventArgs): void {
    this.valueChange.emit(sfStringList(event.value));
  }
}
