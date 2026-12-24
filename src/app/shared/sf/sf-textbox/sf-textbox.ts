import { ChangeDetectionStrategy, Component, OnDestroy, effect, input, output, viewChild } from '@angular/core';
import { TextAreaModule, TextBoxComponent, TextBoxModule } from '@syncfusion/ej2-angular-inputs';
import type { FloatLabelType, TextBoxModel } from '@syncfusion/ej2-inputs';
import { sfPassThrough, sfPickOption } from '../sf-options';

export interface SfTextBoxOptions extends Partial<TextBoxModel> {
  placeholder?: string;
  type?: 'text' | 'password' | 'email' | 'url';
  multiline?: boolean;
  rows?: number;
  clearButton?: boolean;
  debounceMs?: number;
  floatLabelType?: FloatLabelType;
  readonly?: boolean;
  width?: string;
  cssClass?: string;
}

const BOUND = [
  'value',
  'placeholder',
  'floatLabelType',
  'showClearButton',
  'type',
  'readonly',
  'enabled',
  'cssClass',
  'width',
  'multiline',
  'rows',
  'clearButton',
  'debounceMs',
] as const;

/**
 * Adapted from the enterprise-shell text box. Multiline stays on this selector,
 * `clearButton` defaults on, and typing still emits `valueInput`.
 */
@Component({
  selector: 'app-sf-textbox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TextBoxModule, TextAreaModule],
  template: `
    @if (options().multiline || multiline()) {
      <ejs-textarea
        [value]="value()"
        [placeholder]="options().placeholder ?? placeholder()"
        [rows]="options().rows ?? rows()"
        [enabled]="!disabled()"
        [readonly]="options().readonly ?? false"
        [floatLabelType]="options().floatLabelType ?? 'Never'"
        [width]="options().width ?? width()"
        [cssClass]="options().cssClass ?? cssClass()"
        (input)="onRawInput($event.value)"
        (change)="onCommit($event.value)"
      ></ejs-textarea>
    } @else {
      <ejs-textbox
        #box
        [type]="pick('type', options().type ?? 'text')"
        [value]="pick('value', value())"
        [placeholder]="pick('placeholder', options().placeholder ?? placeholder())"
        [showClearButton]="pick('showClearButton', options().clearButton ?? clearButton())"
        [enabled]="pick('enabled', !disabled())"
        [readonly]="pick('readonly', options().readonly ?? false)"
        [floatLabelType]="pick('floatLabelType', options().floatLabelType ?? 'Never')"
        [width]="pick('width', options().width ?? width())"
        [cssClass]="pick('cssClass', options().cssClass ?? cssClass())"
        (input)="onRawInput($event.value)"
        (change)="onCommit($event.value)"
      ></ejs-textbox>
    }
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
  `,
})
export class SfTextBoxComponent implements OnDestroy {
  readonly value = input<string>('');
  readonly placeholder = input<string>('');
  readonly multiline = input<boolean>(false);
  readonly rows = input<number>(3);
  readonly clearButton = input<boolean>(true);
  readonly disabled = input<boolean>(false);
  readonly width = input<string>('100%');
  readonly cssClass = input<string>('');
  readonly options = input<SfTextBoxOptions>({});

  readonly valueChange = output<string>();
  readonly valueInput = output<string>();

  private readonly box = viewChild<TextBoxComponent>('box');
  private debounceTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => {
      if (this.options().multiline || this.multiline()) return;
      sfPassThrough(this.box(), this.options(), BOUND);
    });
  }

  protected pick<K extends keyof TextBoxModel>(key: K, fallback: TextBoxModel[K]): TextBoxModel[K] {
    return sfPickOption(this.options() as Partial<TextBoxModel>, key, fallback);
  }

  protected onRawInput(val: string | undefined): void {
    const str = val ?? '';
    const ms = this.options().debounceMs ?? 0;
    if (ms > 0) {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => this.valueInput.emit(str), ms);
    } else {
      this.valueInput.emit(str);
    }
  }

  protected onCommit(val: string | undefined): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.valueChange.emit(val ?? '');
  }

  ngOnDestroy(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
  }
}
