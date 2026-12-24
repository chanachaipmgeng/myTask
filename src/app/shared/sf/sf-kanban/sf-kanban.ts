import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  TemplateRef,
  ViewChild,
  input,
  output,
  viewChild,
} from '@angular/core';
import {
  CardClickEventArgs,
  CardSettingsModel,
  ColumnsModel,
  DialogEventArgs,
  DragEventArgs,
  KanbanComponent,
  KanbanModel,
  KanbanModule,
  SwimlaneSettingsModel,
} from '@syncfusion/ej2-angular-kanban';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { sfOption, watchSfOptions } from '../sf-options';

const KANBAN_BOUND = [
  'id',
  'cssClass',
  'keyField',
  'height',
  'width',
  'columns',
  'dataSource',
  'cardSettings',
  'swimlaneSettings',
  'allowDragAndDrop',
  'enableTooltip',
  'motion',
] as const;

/**
 * Adapted from the enterprise-shell kanban. Pages still bind Scorecard `data`,
 * Syncfusion `columns`, `cardTemplate`, `cardClick`, and `dialogOpen`. Template
 * `cards` with `id` / `title` / `status` is not the board contract.
 */
export interface SfKanbanOptions extends Partial<KanbanModel> {
  id?: string;
  keyField?: string;
  height?: string;
  allowDragAndDrop?: boolean;
  showColumnCount?: boolean;
  enableTooltip?: boolean;
  cssClass?: string;
  motion?: MotionInput;
}

@Component({
  selector: 'app-sf-kanban',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, KanbanModule, MotionWrapperComponent],
  template: `
    <app-motion-wrapper
      [config]="options().motion"
      variant="fade-up"
      [refreshKey]="data().length"
    >
      <ejs-kanban
        #kanbanRef
        [id]="sfOption(options(), 'id', 'sf-kanban')"
        [cssClass]="resolvedCssClass()"
        [keyField]="sfOption(options(), 'keyField', 'status')"
        [height]="sfOption(options(), 'height', 'auto')"
        width="100%"
        [columns]="columns()"
        [dataSource]="data()"
        [cardSettings]="cardSettings()"
        [swimlaneSettings]="swimlaneSettings()"
        [allowDragAndDrop]="sfOption(options(), 'allowDragAndDrop', true)"
        [enableTooltip]="sfOption(options(), 'enableTooltip', false)"
        (dragStop)="dragStop.emit($event)"
        (cardClick)="cardClick.emit($event)"
        (dialogOpen)="dialogOpen.emit($event)"
      >
        @if (cardTemplate(); as tpl) {
          <ng-template #cardSettingsTemplate let-cardData>
            <ng-container *ngTemplateOutlet="tpl; context: { $implicit: cardData }"></ng-container>
          </ng-template>
        }
      </ejs-kanban>
    </app-motion-wrapper>
  `,
})
export class SfKanbanComponent {
  @ViewChild('kanbanRef') private kanbanRef?: KanbanComponent;
  private readonly kanbanQuery = viewChild<KanbanComponent>('kanbanRef');
  protected readonly sfOption = sfOption;

  readonly data = input<object[]>([]);
  readonly columns = input<ColumnsModel[]>([]);
  readonly cardSettings = input<CardSettingsModel>({ headerField: 'id', contentField: 'title' });
  readonly swimlaneSettings = input<SwimlaneSettingsModel>({});
  readonly cardTemplate = input<TemplateRef<{ $implicit: any }> | null>(null);
  readonly options = input<SfKanbanOptions>({});

  readonly dragStop = output<DragEventArgs>();
  readonly cardClick = output<CardClickEventArgs>();
  readonly dialogOpen = output<DialogEventArgs>();

  constructor() {
    watchSfOptions(this.kanbanQuery, this.options, KANBAN_BOUND);
  }

  protected resolvedCssClass(): string {
    const extra = sfOption(this.options(), 'cssClass', '');
    return extra ? `pipeline-board ${extra}` : 'pipeline-board';
  }

  refresh(): void {
    this.kanbanRef?.refresh();
  }

  instance(): KanbanComponent | undefined {
    return this.kanbanRef;
  }
}
