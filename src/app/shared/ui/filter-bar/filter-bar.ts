import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SfTextBoxComponent } from '../../sf/sf-textbox/sf-textbox';

@Component({
  selector: 'app-filter-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SfTextBoxComponent],
  template: `
    <div class="filter-bar p-3 rounded-2xl border border-[color:var(--border)] bg-[color:var(--surface)] shadow-xs flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
        @if (showSearch()) {
          <div class="filter-bar__search w-full max-w-xs">
            <app-sf-textbox
              [value]="searchQuery()"
              [options]="{
                placeholder: searchPlaceholder(),
                              }"
              (valueChange)="onSearchChange($event)"
            />
          </div>
        }
        <div class="filter-bar__filters flex flex-wrap items-center gap-2">
          <ng-content select="[filters]" />
        </div>
      </div>

      <div class="filter-bar__actions flex items-center gap-2">
        <ng-content select="[actions]" />
      </div>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      width: 100%;
    }
  `],
})
export class FilterBarComponent {
  readonly searchQuery = input<string>('');
  readonly searchPlaceholder = input<string>('ค้นหารายการ...');
  readonly showSearch = input<boolean>(true);

  readonly searchChange = output<string>();

  protected onSearchChange(val: string): void {
    this.searchChange.emit(val);
  }
}
