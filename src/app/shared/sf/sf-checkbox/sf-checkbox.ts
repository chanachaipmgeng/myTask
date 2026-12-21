import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ChangeEventArgs, CheckBoxModule } from '@syncfusion/ej2-angular-buttons';

export interface SfCheckboxOptions {
  labelPosition?: 'Before' | 'After';
  indeterminate?: boolean;
  cssClass?: string;
}

@Component({
  selector: 'app-sf-checkbox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckBoxModule],
  host: { '[class.is-bare]': '!label()' },
  template: `
    <ejs-checkbox
      [label]="label()"
      [checked]="checked()"
      [disabled]="disabled()"
      [indeterminate]="options().indeterminate ?? false"
      [labelPosition]="options().labelPosition ?? 'After'"
      [cssClass]="options().cssClass ?? cssClass()"
      [htmlAttributes]="htmlAttributes()"
      (change)="onChange($event)"
    ></ejs-checkbox>
  `,
})
export class SfCheckboxComponent {
  readonly label = input<string>('');
  /** Name read by screen readers when there is no visible label (table cells, card toggles). */
  readonly ariaLabel = input<string>('');
  readonly checked = input<boolean>(false);
  readonly disabled = input<boolean>(false);
  readonly cssClass = input<string>('');
  readonly options = input<SfCheckboxOptions>({});

  readonly checkedChange = output<boolean>();

  protected readonly htmlAttributes = computed(() => {
    const attrs: Record<string, string> = {};
    const name = this.ariaLabel();
    if (name && !this.label()) attrs['aria-label'] = name;
    return attrs;
  });

  protected onChange(event: ChangeEventArgs): void {
    this.checkedChange.emit(Boolean(event.checked));
  }
}
