import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, TemplateRef, computed, input, output } from '@angular/core';
import { ChangeEventArgs, DropDownListModule, FieldSettingsModel } from '@syncfusion/ej2-angular-dropdowns';

export interface SfDropdownOptions {
  placeholder?: string;
  filterBarPlaceholder?: string;
  allowFiltering?: boolean;
  showClearButton?: boolean;
  enableVirtualization?: boolean;
  width?: string;
  popupHeight?: string;
  popupWidth?: string;
  cssClass?: string;
  /** Merged into `fields.groupBy`. Existing `[fields]` stay in place when this is unset. */
  groupBy?: string;
}

@Component({
  selector: 'app-sf-dropdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, DropDownListModule],
  template: `
    <ejs-dropdownlist
      [dataSource]="items()"
      [fields]="resolvedFields()"
      [value]="value()"
      [enabled]="!disabled()"
      [placeholder]="options().placeholder ?? placeholder()"
      [allowFiltering]="options().allowFiltering ?? allowFiltering()"
      filterType="Contains"
      [filterBarPlaceholder]="options().filterBarPlaceholder ?? filterBarPlaceholder()"
      [showClearButton]="options().showClearButton ?? showClearButton()"
      [enableVirtualization]="options().enableVirtualization ?? false"
      [width]="options().width ?? width()"
      [popupHeight]="options().popupHeight ?? '280px'"
      [popupWidth]="options().popupWidth ?? popupWidth()"
      [cssClass]="options().cssClass ?? cssClass()"
      (change)="onChange($event)"
    >
      @if (itemTemplate(); as tpl) {
        <ng-template #itemTemplate let-data>
          <ng-container *ngTemplateOutlet="tpl; context: { $implicit: data }"></ng-container>
        </ng-template>
      }
    </ejs-dropdownlist>
  `,
  styles: `
    :host {
      display: inline-block;
      min-width: 0;
    }
  `,
})
export class SfDropdownComponent {
  readonly items = input<object[] | string[]>([]);
  readonly fields = input<FieldSettingsModel>({ text: 'text', value: 'value' });
  readonly value = input<string | number | null>('');
  readonly placeholder = input<string>('เลือก...');
  readonly allowFiltering = input<boolean>(false);
  readonly filterBarPlaceholder = input<string>('ค้นหา...');
  readonly showClearButton = input<boolean>(false);
  readonly disabled = input<boolean>(false);
  readonly width = input<string>('100%');
  readonly popupWidth = input<string>('100%');
  readonly cssClass = input<string>('');
  /** Group header field. Unset leaves the current flat list. */
  readonly groupBy = input<string | undefined>(undefined);
  /** Custom row. Pass an `ng-template` ref. Unset keeps the default item text. */
  readonly itemTemplate = input<TemplateRef<{ $implicit: unknown }> | null>(null);
  readonly options = input<SfDropdownOptions>({});

  protected readonly resolvedFields = computed<FieldSettingsModel>(() => {
    const base = this.fields();
    const groupBy = this.options().groupBy ?? this.groupBy();
    if (!groupBy) return base;
    return { ...base, groupBy };
  });

  readonly valueChange = output<string>();
  readonly rawChange = output<ChangeEventArgs>();

  protected onChange(event: ChangeEventArgs): void {
    this.rawChange.emit(event);
    this.valueChange.emit(event.value == null ? '' : String(event.value));
  }
}
