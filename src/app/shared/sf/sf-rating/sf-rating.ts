import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, input, output, viewChild } from '@angular/core';
import { RatingComponent, RatingModule } from '@syncfusion/ej2-angular-inputs';
import type { RatingModel } from '@syncfusion/ej2-inputs';
import { opinionStarsOrNull } from '../../../../../shared/domain/opinion-stars';
import { sfOption, sfPassThrough } from '../sf-options';

/**
 * Adapted from the enterprise-shell rating. Pages still bind `value` that may
 * be null, `compact`, Thai labels, and the row-click guard. Template rating
 * starts at 0, has no compact mode, and emits on every value change.
 */
let nextRatingId = 1;

/**
 * Inside a grid cell template the grid clears its rows before Angular destroys the rating, so
 * Syncfusion's destroy removes stars, label and wrapper that are no longer in the DOM and throws
 * "Cannot read properties of null (reading 'removeChild')". Before destroy, detached pieces get a
 * throwaway parent so the full cleanup still runs. Patched per instance: a prototype patch did not
 * reach the class the Angular component extends.
 */
type RatingInternals = {
  destroy?: () => void;
  wrapper?: HTMLElement | null;
  spanLabel?: HTMLElement | null;
  resetElement?: HTMLElement | null;
  ratingItemList?: HTMLElement | null;
  itemElements?: HTMLElement[];
};

function adoptDetachedParts(rating: RatingComponent | undefined): void {
  const target = rating as unknown as RatingInternals | undefined;
  const destroy = target?.destroy;
  if (!target || !destroy) return;
  target.destroy = function (this: RatingInternals) {
    const scratch = document.createElement('div');
    const parts = [this.wrapper, this.ratingItemList, this.spanLabel, this.resetElement, ...(this.itemElements ?? [])];
    for (const part of parts) {
      if (part && !part.parentNode) scratch.appendChild(part);
    }
    destroy.call(this);
  };
}

interface RatingValueEvent {
  value?: number;
  isInteracted?: boolean;
}

interface RatingLabelContext {
  value?: number;
}

@Component({
  selector: 'app-sf-rating',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RatingModule],
  host: {
    '[class.compact]': 'compact()',
    '[attr.data-stars]': 'displayValue()',
    '[attr.aria-label]': 'label()',
    '(mousedown)': 'keepGridRow($event)',
    '(click)': 'keepGridRow($event)',
  },
  template: `
    <input
      ejs-rating
      type="text"
      [id]="autoId"
      cssClass="app-sf-rating"
      [value]="displayValue()"
      [itemsCount]="5"
      [min]="0"
      precision="Full"
      [allowReset]="false"
      [enableAnimation]="false"
      [readOnly]="resolvedReadOnly()"
      [disabled]="resolvedDisabled()"
      [showLabel]="resolvedShowLabel()"
      [showTooltip]="true"
      labelPosition="Right"
      [emptyTemplate]="emptyTpl"
      [fullTemplate]="fullTpl"
      [labelTemplate]="labelTpl"
      [tooltipTemplate]="tooltipTpl"
      (valueChanged)="onChanged($event)"
    />
    <ng-template #emptyTpl>
      <svg class="app-sf-star" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 3.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.6 7.2 18.1l.9-5.4L4.2 8.9l5.4-.8L12 3.2z"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linejoin="round"
        />
      </svg>
    </ng-template>
    <ng-template #fullTpl>
      <svg class="app-sf-star" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 3.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.6 7.2 18.1l.9-5.4L4.2 8.9l5.4-.8L12 3.2z"
          fill="currentColor"
          stroke="currentColor"
          stroke-width="1.2"
          stroke-linejoin="round"
        />
      </svg>
    </ng-template>
    <ng-template #labelTpl let-data>
      <span class="app-sf-rating-label">{{ labelFor(data) }}</span>
    </ng-template>
    <ng-template #tooltipTpl let-data>
      <span>{{ labelFor(data) }}</span>
    </ng-template>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      max-width: 100%;
      vertical-align: middle;
    }

    :host ::ng-deep .e-rating-container.app-sf-rating {
      width: auto;
    }

    :host ::ng-deep .app-sf-star {
      display: block;
      width: 1.05em;
      height: 1.05em;
    }

    :host ::ng-deep .e-rating-item-container {
      color: var(--color-sf-rating-unrated-color, #9ca3af);
    }

    :host ::ng-deep .e-rating-item-container.e-rating-selected {
      color: var(--color-sf-rating-selected-color, #f59e0b);
    }

    :host ::ng-deep .e-rating-item-list:hover .e-rating-item-container.e-rating-selected {
      color: var(--color-sf-rating-selected-hover-color, #d97706);
    }

    :host ::ng-deep .app-sf-rating-label {
      font-size: 12px;
      line-height: 1.2;
      color: var(--muted, #64748b);
      white-space: nowrap;
    }

    :host(.compact) ::ng-deep .e-rating-item-list {
      margin: 0;
    }

    :host(.compact) ::ng-deep .e-rating-item-container {
      font-size: 16px;
      padding: 1px 2px;
    }
  `,
})
export class SfRatingComponent {
  private readonly autoId = `sf-rating-${nextRatingId++}`;
  private readonly rating = viewChild(RatingComponent);

  readonly value = input<number | null>(null);
  readonly readOnly = input(false);
  readonly disabled = input(false);
  readonly showLabel = input(true);
  readonly compact = input(false);
  readonly label = input('ให้ดาว');

  readonly valueChange = output<number>();
  readonly options = input<Partial<RatingModel>>({});

  protected readonly displayValue = computed(() => opinionStarsOrNull(this.value()) ?? 0);
  protected readonly resolvedReadOnly = computed(() => sfOption(this.options(), 'readOnly', this.readOnly()));
  protected readonly resolvedDisabled = computed(() => sfOption(this.options(), 'disabled', this.disabled()));
  protected readonly resolvedShowLabel = computed(() => sfOption(this.options(), 'showLabel', this.showLabel()));

  constructor() {
    afterNextRender(() => adoptDetachedParts(this.rating()));
    effect(() => {
      sfPassThrough(this.rating(), this.options(), [
        'value',
        'readOnly',
        'disabled',
        'showLabel',
        'itemsCount',
        'min',
        'precision',
        'allowReset',
        'enableAnimation',
        'showTooltip',
        'labelPosition',
        'cssClass',
      ]);
    });
  }

  protected labelFor(data: RatingLabelContext | number | null | undefined): string {
    const raw = typeof data === 'number' || data == null ? data : data.value;
    const stars = opinionStarsOrNull(raw);
    return stars == null ? 'ยังไม่ให้ดาว' : `${stars} จาก 5`;
  }

  protected onChanged(event: RatingValueEvent): void {
    if (this.resolvedReadOnly() || this.resolvedDisabled()) return;
    if (!event?.isInteracted) return;
    const stars = opinionStarsOrNull(event.value);
    if (stars == null || stars === opinionStarsOrNull(this.value())) return;
    this.valueChange.emit(stars);
  }

  /** Keep a grid row click from swallowing the star pick. */
  protected keepGridRow(event: Event): void {
    if (!this.resolvedReadOnly()) {
      event.stopPropagation();
    }
  }
}
