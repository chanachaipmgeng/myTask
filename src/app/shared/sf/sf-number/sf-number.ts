import { ChangeDetectionStrategy, Component, computed, effect, input, output, viewChild } from '@angular/core';
import { NumericTextBoxComponent, NumericTextBoxModule } from '@syncfusion/ej2-angular-inputs';
import type { NumericTextBoxModel } from '@syncfusion/ej2-inputs';
import { sfPassThrough, sfPickOption } from '../sf-options';

export type SfNumberPreset = 'default' | 'yearBe' | 'md' | 'int' | 'percent';

export interface SfNumberOptions extends Partial<NumericTextBoxModel> {
  preset?: SfNumberPreset;
  min?: number;
  max?: number;
  step?: number;
  format?: string;
  decimals?: number;
  showSpinButton?: boolean;
  width?: string;
  placeholder?: string;
}

const BOUND = [
  'value',
  'enabled',
  'min',
  'max',
  'step',
  'format',
  'decimals',
  'showSpinButton',
  'width',
  'placeholder',
  'preset',
] as const;

/** Adapted from the enterprise-shell number box. Scorecard presets and ranges stay. */
@Component({
  selector: 'app-sf-number',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NumericTextBoxModule],
  template: `
    <ejs-numerictextbox
      #box
      [value]="pick('value', value() ?? undefined)"
      [enabled]="pick('enabled', !disabled())"
      [min]="resolvedMin()"
      [max]="resolvedMax()"
      [step]="resolvedStep()"
      [format]="resolvedFormat()"
      [decimals]="resolvedDecimals()"
      [showSpinButton]="pick('showSpinButton', options().showSpinButton ?? true)"
      [width]="pick('width', options().width ?? width())"
      [placeholder]="pick('placeholder', options().placeholder ?? placeholder())"
      (change)="onChange($event)"
    />
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
  `,
})
export class SfNumberComponent {
  readonly value = input<number | null>(0);
  readonly preset = input<SfNumberPreset>('default');
  readonly min = input<number | undefined>(undefined);
  readonly max = input<number | undefined>(undefined);
  readonly step = input<number | undefined>(undefined);
  readonly format = input<string | undefined>(undefined);
  readonly disabled = input<boolean>(false);
  readonly width = input<string>('100%');
  readonly placeholder = input<string>('');
  readonly options = input<SfNumberOptions>({});

  readonly valueChange = output<number>();

  private readonly box = viewChild<NumericTextBoxComponent>('box');
  private readonly activePreset = computed(() => this.options().preset ?? this.preset());

  protected readonly resolvedFormat = computed(() => {
    const explicit = this.options().format ?? this.format();
    if (explicit) return explicit;
    switch (this.activePreset()) {
      case 'yearBe':
        return '####';
      case 'md':
        return 'n2';
      case 'int':
        return 'n0';
      case 'percent':
        return 'n0';
      default:
        return 'n2';
    }
  });

  protected readonly resolvedDecimals = computed(() => {
    if (this.options().decimals != null) return this.options().decimals!;
    const p = this.activePreset();
    return p === 'yearBe' || p === 'int' || p === 'percent' ? 0 : 2;
  });

  protected readonly resolvedStep = computed(() => {
    const explicit = this.options().step ?? this.step();
    if (explicit != null) return explicit;
    return this.activePreset() === 'md' ? 0.25 : 1;
  });

  protected readonly resolvedMin = computed(() => this.options().min ?? this.min() ?? (this.activePreset() === 'yearBe' ? 2550 : 0));
  protected readonly resolvedMax = computed(() => this.options().max ?? this.max() ?? (this.activePreset() === 'yearBe' ? 2650 : 999999));

  constructor() {
    effect(() => {
      sfPassThrough(this.box(), this.options(), BOUND);
    });
  }

  protected pick<K extends keyof NumericTextBoxModel>(key: K, fallback: NumericTextBoxModel[K]): NumericTextBoxModel[K] {
    return sfPickOption(this.options(), key, fallback);
  }

  protected onChange(event: { value?: number | null }): void {
    const num = typeof event.value === 'number' && Number.isFinite(event.value) ? event.value : 0;
    this.valueChange.emit(num);
  }
}
