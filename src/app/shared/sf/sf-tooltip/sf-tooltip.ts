import { ChangeDetectionStrategy, Component, ViewChild, effect, input } from '@angular/core';
import { TooltipComponent, TooltipModule } from '@syncfusion/ej2-angular-popups';

export type SfTooltipPosition = 'TopCenter' | 'BottomCenter' | 'LeftCenter' | 'RightCenter';

/**
 * Syncfusion tooltip (Tailwind 3 theme, light/dark via the active stylesheet).
 * Pass an empty content to keep the wrap in the layout without opening a tip —
 * used when the same control shows a readable label.
 */
@Component({
  selector: 'app-sf-tooltip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TooltipModule],
  host: {
    '[class.is-stretch]': 'stretch()',
    '[class.is-fill]': 'fill()',
  },
  template: `
    <ejs-tooltip
      #tipRef
      [content]="content()"
      [position]="position()"
      opensOn="Hover"
      [openDelay]="180"
      cssClass="app-sf-tooltip"
      [showTipPointer]="true"
      [windowCollision]="true"
      (beforeOpen)="guard($event)"
    >
      <ng-content />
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
  @ViewChild('tipRef') private tipRef?: TooltipComponent;
  readonly content = input('');
  readonly position = input<SfTooltipPosition>('BottomCenter');
  /** Nav rows: the projected control should fill the rail. */
  readonly stretch = input(false);
  /** Footer profile: grow beside the logout icon. */
  readonly fill = input(false);

  constructor() {
    effect(() => {
      if (!this.content().trim()) {
        try {
          this.tipRef?.close();
        } catch {
          // ignore if tooltip not initialized yet
        }
      }
    });
  }

  protected guard(args: { cancel: boolean }): void {
    if (!this.content().trim()) args.cancel = true;
  }
}
