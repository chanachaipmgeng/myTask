import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  TemplateRef,
  computed,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { TooltipComponent, TooltipModule } from '@syncfusion/ej2-angular-popups';
import { Position, TooltipModel } from '@syncfusion/ej2-popups';

export type SfTooltipPosition = Position;
export type SfTooltipOpenMode = 'Auto' | 'Hover' | 'Click' | 'Focus' | 'Custom';
export type SfTooltipOptions = Partial<TooltipModel>;

/**
 * Adapted from the enterprise-shell tooltip. Empty content still keeps the wrap
 * in the layout and does not open a tip. Stretch and fill classes stay.
 */
@Component({
  selector: 'app-sf-tooltip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TooltipModule, NgTemplateOutlet],
  host: {
    '[class.is-stretch]': 'stretch()',
    '[class.is-fill]': 'fill()',
  },
  template: `
    <ejs-tooltip
      [content]="resolvedContent()"
      [position]="resolvedPosition()"
      [opensOn]="resolvedOpensOn()"
      [openDelay]="resolvedOpenDelay()"
      [closeDelay]="resolvedCloseDelay()"
      cssClass="app-sf-tooltip"
      [showTipPointer]="options().showTipPointer ?? true"
      [windowCollision]="options().windowCollision ?? true"
      (beforeOpen)="guard($event)"
    >
      <ng-content />
      @if (contentView(); as tpl) {
        <ng-template #content>
          <ng-container *ngTemplateOutlet="tpl" />
        </ng-template>
      }
    </ejs-tooltip>
  `,
  styles: `
    :host {
      display: inline-flex;
      vertical-align: middle;
      max-width: 100%;
    }
    :host(.is-stretch),
    :host(.is-fill) {
      display: flex;
      width: 100%;
      min-width: 0;
    }
    :host(.is-fill) {
      flex: 1 1 auto;
    }
    :host(.is-stretch) ejs-tooltip,
    :host(.is-fill) ejs-tooltip {
      display: flex;
      flex: 1 1 auto;
      width: 100%;
      min-width: 0;
    }
  `,
})
export class SfTooltipComponent {
  private readonly tipRef = viewChild(TooltipComponent);
  private alive = true;

  readonly content = input('');
  readonly position = input<SfTooltipPosition>('BottomCenter');
  readonly opensOn = input<SfTooltipOpenMode>('Hover');
  readonly openDelay = input(180);
  readonly closeDelay = input(0);
  readonly contentTemplate = input<TemplateRef<unknown> | undefined>(undefined);
  readonly stretch = input(false);
  readonly fill = input(false);
  readonly options = input<SfTooltipOptions>({});

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.alive = false;
    });
    effect(() => {
      if (!this.hasBody()) {
        try {
          this.tipRef()?.close();
        } catch {
          // ignore if tooltip not initialized yet
        }
      }
    });
  }

  protected readonly resolvedPosition = computed(() => this.options().position ?? this.position());
  protected readonly resolvedOpensOn = computed(() => this.options().opensOn ?? this.opensOn());
  protected readonly resolvedOpenDelay = computed(() => this.options().openDelay ?? this.openDelay());
  protected readonly resolvedCloseDelay = computed(() => this.options().closeDelay ?? this.closeDelay());

  protected readonly contentView = computed(() => {
    if (this.options().content !== undefined) return null;
    return this.contentTemplate() ?? null;
  });

  protected readonly resolvedContent = computed((): TooltipModel['content'] => {
    if (this.options().content !== undefined) return this.options().content;
    if (this.contentTemplate()) return '';
    return this.content();
  });

  protected guard(args: { cancel?: boolean }): void {
    if (this.hasBody()) return;
    args.cancel = true;
  }

  private hasBody(): boolean {
    if (this.contentView()) return true;
    const content = this.options().content;
    if (content !== undefined) {
      if (typeof content === 'string') return content.trim().length > 0;
      return content != null;
    }
    return this.content().trim().length > 0;
  }
}
