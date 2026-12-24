import { ChangeDetectionStrategy, Component, computed, inject, input, viewChild } from '@angular/core';
import { ProgressBarComponent, ProgressBarModel, ProgressBarModule, ProgressType } from '@syncfusion/ej2-angular-progressbar';
import { ThemeService } from '../../../core/theme.service';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { sfOption, watchSfOptions } from '../sf-options';

export type SfProgressTone = 'primary' | 'success' | 'warning' | 'danger' | 'auto';

export interface SfProgressOptions extends Partial<Omit<ProgressBarModel, 'cornerRadius' | 'height' | 'width'>> {
  type?: ProgressType;
  minimum?: number;
  maximum?: number;
  height?: string;
  width?: string;
  trackThickness?: number;
  progressThickness?: number;
  cornerRadius?: 'None' | 'Round' | 'Round4px' | 'Auto';
  showProgressValue?: boolean;
  isStriped?: boolean;
  animated?: boolean;
  tone?: SfProgressTone;
  segmentCount?: number;
  progressColor?: string;
  trackColor?: string;
  motion?: MotionInput;
}

const PROGRESS_BOUND = [
  'id',
  'type',
  'value',
  'minimum',
  'maximum',
  'height',
  'width',
  'trackThickness',
  'progressThickness',
  'cornerRadius',
  'showProgressValue',
  'isStriped',
  'segmentCount',
  'trackColor',
  'progressColor',
  'animation',
  'theme',
  'tone',
  'animated',
  'motion',
] as const;

let nextProgressId = 1;

/**
 * Scorecard selector `app-sf-progress`, adapted from the template progress bar.
 * `id`, brand track color, and tones `primary` / `auto` stay. Template
 * `app-sf-progress-bar` uses Syncfusion `role` and its own generated id.
 */
@Component({
  selector: 'app-sf-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ProgressBarModule, MotionWrapperComponent],
  template: `
    <app-motion-wrapper
      [config]="options().motion"
      variant="fade-up"
      [refreshKey]="value()"
    >
      <ejs-progressbar
        #bar
        [id]="resolvedId()"
        [type]="resolvedType()"
        [value]="value()"
        [minimum]="resolvedMin()"
        [maximum]="resolvedMax()"
        [height]="resolvedHeight()"
        [width]="resolvedWidth()"
        [trackThickness]="resolvedTrackThickness()"
        [progressThickness]="resolvedProgressThickness()"
        [cornerRadius]="resolvedCornerRadius()"
        [showProgressValue]="resolvedShowLabel()"
        [isStriped]="resolvedStriped()"
        [segmentCount]="resolvedSegments()"
        [trackColor]="trackColor()"
        [progressColor]="progressColor()"
        [animation]="animationConfig()"
        [theme]="theme.sfTheme()"
      ></ejs-progressbar>
    </app-motion-wrapper>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
  `,
})
export class SfProgressComponent {
  protected readonly theme = inject(ThemeService);
  private readonly autoId = `sf-prog-${nextProgressId++}`;
  private readonly bar = viewChild<ProgressBarComponent>('bar');

  readonly id = input<string>('');
  readonly value = input<number>(0);
  readonly minimum = input<number>(0);
  readonly maximum = input<number>(100);
  readonly type = input<ProgressType>('Linear');
  readonly height = input<string>('12');
  readonly width = input<string>('100%');
  readonly tone = input<SfProgressTone>('primary');
  readonly showProgressValue = input<boolean>(false);
  readonly isStriped = input<boolean>(false);
  readonly animated = input<boolean>(false);
  readonly options = input<SfProgressOptions>({});

  constructor() {
    watchSfOptions(this.bar, this.options, PROGRESS_BOUND);
  }

  protected readonly resolvedId = computed(() => this.id() || this.autoId);
  protected readonly resolvedType = computed(() => sfOption(this.options(), 'type', this.type()));
  protected readonly resolvedMin = computed(() => sfOption(this.options(), 'minimum', this.minimum()));
  protected readonly resolvedMax = computed(() => sfOption(this.options(), 'maximum', this.maximum()));
  protected readonly resolvedHeight = computed(() => sfOption(this.options(), 'height', this.height()));
  protected readonly resolvedWidth = computed(() => sfOption(this.options(), 'width', this.width()));
  protected readonly resolvedTrackThickness = computed(() => sfOption(this.options(), 'trackThickness', 8));
  protected readonly resolvedProgressThickness = computed(() => sfOption(this.options(), 'progressThickness', 8));
  protected readonly resolvedCornerRadius = computed(() => sfOption(this.options(), 'cornerRadius', 'Round'));
  protected readonly resolvedShowLabel = computed(
    () => sfOption(this.options(), 'showProgressValue', this.showProgressValue()),
  );
  protected readonly resolvedStriped = computed(() => sfOption(this.options(), 'isStriped', this.isStriped()));
  protected readonly resolvedSegments = computed(() => sfOption(this.options(), 'segmentCount', 1));

  protected readonly trackColor = computed(
    () =>
      sfOption(
        this.options(),
        'trackColor',
        this.theme.isDark() ? 'rgba(148, 179, 255, 0.14)' : 'rgba(39, 70, 179, 0.12)',
      ),
  );

  protected readonly progressColor = computed(() => {
    const custom = sfOption(this.options(), 'progressColor', '');
    if (custom) return custom;
    const tone = sfOption(this.options(), 'tone', this.tone());
    if (tone === 'success') return '#10b981';
    if (tone === 'warning') return '#f59e0b';
    if (tone === 'danger') return '#f43f5e';
    if (tone === 'auto') {
      const max = this.resolvedMax() || 100;
      const pct = (this.value() / max) * 100;
      if (pct >= 80) return '#10b981';
      if (pct >= 55) return '#f59e0b';
      return '#f43f5e';
    }
    return this.theme.isDark() ? '#5f7ce3' : '#2746b3';
  });

  protected readonly animationConfig = computed(() => ({
    enable: sfOption(this.options(), 'animated', this.animated()),
    duration: 450,
    delay: 0,
  }));
}
