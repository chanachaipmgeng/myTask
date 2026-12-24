import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, TemplateRef, input, output } from '@angular/core';
import { Orientation, SplitterModule } from '@syncfusion/ej2-angular-layouts';
import { ExpandedEventArgs, ResizeEventArgs, ResizingEventArgs, type SplitterModel } from '@syncfusion/ej2-layouts';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { sfOption } from '../sf-options';

export interface SfSplitterPane {
  id: string;
  size?: string;
  min?: string;
  max?: string;
  collapsible?: boolean;
  resizable?: boolean;
}

export interface SfSplitterOptions extends Partial<SplitterModel> {
  height?: string;
  orientation?: Orientation;
  separatorSize?: number;
  cssClass?: string;
  motion?: MotionInput;
}

@Component({
  selector: 'app-sf-splitter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, SplitterModule, MotionWrapperComponent],
  template: `
    <app-motion-wrapper [config]="options().motion" variant="fade-up">
      <ejs-splitter
        [height]="sfOption(options(), 'height', '580px')"
        [orientation]="sfOption(options(), 'orientation', 'Horizontal')"
        [separatorSize]="sfOption(options(), 'separatorSize', 4)"
        [cssClass]="options().cssClass ?? ''"
        (resizeStart)="resizeStart.emit($event)"
        (resizing)="resizing.emit($event)"
        (resizeStop)="resizeStop.emit($event)"
        (collapsed)="collapsed.emit($event)"
        (expanded)="expanded.emit($event)"
      >
        <e-panes>
          @for (pane of panes(); track pane.id) {
            <e-pane
              [size]="pane.size ?? ''"
              [min]="pane.min ?? ''"
              [max]="pane.max ?? ''"
              [collapsible]="pane.collapsible ?? false"
              [resizable]="pane.resizable ?? true"
            >
              <ng-template #content>
                @if (paneTemplates()[pane.id]; as tpl) {
                  <ng-container *ngTemplateOutlet="tpl"></ng-container>
                }
              </ng-template>
            </e-pane>
          }
        </e-panes>
      </ejs-splitter>
    </app-motion-wrapper>
  `,
})
export class SfSplitterComponent {
  protected readonly sfOption = sfOption;
  readonly panes = input<SfSplitterPane[]>([]);
  readonly paneTemplates = input<Record<string, TemplateRef<unknown>>>({});
  readonly options = input<SfSplitterOptions>({});

  readonly resizeStart = output<ResizeEventArgs>();
  readonly resizing = output<ResizingEventArgs>();
  readonly resizeStop = output<ResizingEventArgs>();
  readonly collapsed = output<ExpandedEventArgs>();
  readonly expanded = output<ExpandedEventArgs>();
}
