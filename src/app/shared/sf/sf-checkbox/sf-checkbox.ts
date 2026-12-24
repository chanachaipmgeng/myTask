import { ChangeDetectionStrategy, Component, computed, effect, input, output, viewChild } from '@angular/core';
import { CheckBoxComponent, CheckBoxModule } from '@syncfusion/ej2-angular-buttons';
import type { CheckBoxModel } from '@syncfusion/ej2-buttons';
import { sfPassThrough, sfPickOption } from '../sf-options';

export interface SfCheckboxOptions extends Partial<CheckBoxModel> {
  labelPosition?: 'Before' | 'After';
  indeterminate?: boolean;
  cssClass?: string;
}

const BOUND = ['label', 'checked', 'disabled', 'indeterminate', 'labelPosition', 'cssClass', 'name'] as const;

/** Adapted from the enterprise-shell checkbox. Keeps `ariaLabel` for unlabeled cells. */
@Component({
  selector: 'app-sf-checkbox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckBoxModule],
  host: { '[class.is-bare]': '!label()' },
  template: `
    <ejs-checkbox
      #box
      [label]="pick('label', label())"
      [checked]="pick('checked', checked())"
      [disabled]="pick('disabled', disabled())"
      [indeterminate]="pick('indeterminate', options().indeterminate ?? indeterminate())"
      [labelPosition]="pick('labelPosition', options().labelPosition ?? labelPosition())"
      [cssClass]="pick('cssClass', options().cssClass ?? cssClass())"
      [htmlAttributes]="htmlAttributes()"
      (change)="onChange($event)"
    />
  `,
})
export class SfCheckboxComponent {
  readonly label = input<string>('');
  /** Name read by screen readers when there is no visible label (table cells, card toggles). */
  readonly ariaLabel = input<string>('');
  readonly checked = input<boolean>(false);
  readonly disabled = input<boolean>(false);
  readonly indeterminate = input(false);
  readonly labelPosition = input<'Before' | 'After'>('After');
  readonly cssClass = input<string>('');
  readonly options = input<SfCheckboxOptions>({});

  readonly checkedChange = output<boolean>();

  private readonly box = viewChild<CheckBoxComponent>('box');

  protected readonly htmlAttributes = computed(() => {
    const attrs: Record<string, string> = {};
    const name = this.ariaLabel();
    if (name && !this.label()) attrs['aria-label'] = name;
    return attrs;
  });

  constructor() {
    effect(() => {
      sfPassThrough(this.box(), this.options(), BOUND);
    });
  }

  protected pick<K extends keyof CheckBoxModel>(key: K, fallback: CheckBoxModel[K]): CheckBoxModel[K] {
    return sfPickOption(this.options(), key, fallback);
  }

  protected onChange(event: { checked?: boolean }): void {
    this.checkedChange.emit(Boolean(event.checked));
  }
}
