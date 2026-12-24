import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, TemplateRef, computed, input, output, viewChild } from '@angular/core';
import { OverflowMode, SelectEventArgs, TabComponent, TabModule } from '@syncfusion/ej2-angular-navigations';
import type { TabModel } from '@syncfusion/ej2-navigations';
import { MotionInput, MotionWrapperComponent } from '../../motion/motion-wrapper';
import { bindUnboundSfOptions, sfOption } from '../sf-options';

export interface SfTabItem {
  id: string;
  header: string;
  iconCss?: string;
  disabled?: boolean;
}

export interface SfTabsOptions extends Partial<TabModel> {
  overflowMode?: OverflowMode;
  allowDragAndDrop?: boolean;
  headerPlacement?: 'Top' | 'Bottom' | 'Left' | 'Right';
  cssClass?: string;
  motion?: MotionInput;
}

const BOUND = ['selectedItem', 'overflowMode', 'allowDragAndDrop', 'headerPlacement', 'cssClass', 'id'] as const;

@Component({
  selector: 'app-sf-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, TabModule, MotionWrapperComponent],
  template: `
    <app-motion-wrapper
      [config]="options().motion"
      variant="fade-up"
      [refreshKey]="selectedItem()"
    >
      <ejs-tab
        #tabRef
        [id]="id()"
        [selectedItem]="selectedItem()"
        [overflowMode]="sfOption(options(), 'overflowMode', 'Scrollable')"
        [allowDragAndDrop]="sfOption(options(), 'allowDragAndDrop', false)"
        [headerPlacement]="sfOption(options(), 'headerPlacement', 'Top')"
        [cssClass]="resolvedCssClass()"
        (selected)="selected.emit($event)"
      >
        <e-tabitems>
          @for (tab of tabs(); track tab.id) {
            <e-tabitem [header]="{ text: tab.header, iconCss: tab.iconCss }" [disabled]="tab.disabled ?? false">
              <ng-template #content>
                @if (tabTemplates()[tab.id]; as tpl) {
                  <ng-container *ngTemplateOutlet="tpl"></ng-container>
                }
              </ng-template>
            </e-tabitem>
          }
        </e-tabitems>
      </ejs-tab>
    </app-motion-wrapper>
  `,
})
export class SfTabsComponent {
  private readonly tabRef = viewChild<TabComponent>('tabRef');
  protected readonly sfOption = sfOption;

  constructor() {
    bindUnboundSfOptions(this.tabRef, this.options, BOUND);
  }

  readonly id = input<string>('');
  readonly tabs = input<SfTabItem[]>([]);
  readonly tabTemplates = input<Record<string, TemplateRef<unknown>>>({});
  readonly selectedItem = input<number>(0);
  readonly cssClass = input<string>('');
  readonly options = input<SfTabsOptions>({});

  readonly selected = output<SelectEventArgs>();

  protected readonly resolvedCssClass = computed(() => {
    const extra = this.options().cssClass ?? this.cssClass();
    return extra ? `sf-tabs ${extra}` : 'sf-tabs';
  });

  select(index: number): void {
    this.tabRef()?.select(index);
  }

  instance(): TabComponent | undefined {
    return this.tabRef();
  }
}
