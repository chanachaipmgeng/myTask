import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  input,
  output,
} from '@angular/core';
import { ButtonModule } from '@syncfusion/ej2-angular-buttons';
import { SfTooltipComponent } from '../../sf/sf-tooltip/sf-tooltip';

@Component({
  selector: 'app-detail-drawer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, SfTooltipComponent],
  template: `
    @if (open()) {
      <!-- Backdrop -->
      <div
        class="fixed inset-x-0 top-[56px] bottom-0 z-40 bg-slate-950/60 backdrop-blur-xs transition-opacity duration-200"
        aria-hidden="true"
        (click)="close.emit()"
      ></div>

      <!-- Drawer Panel -->
      <aside
        class="fixed right-0 top-[56px] bottom-0 z-50 flex flex-col bg-[color:var(--surface)] border-l border-[color:var(--border)] shadow-2xl transition-transform duration-300 ease-out"
        [style.width]="width()"
        role="dialog"
        aria-modal="true"
        [attr.aria-label]="title()"
      >
        <!-- Header -->
        <div class="flex items-center justify-between gap-3 px-6 py-4 border-b border-[color:var(--border)] bg-slate-50/50 dark:bg-slate-900/50">
          <div class="min-w-0 flex-1">
            <h2 class="text-base font-bold text-[color:var(--text)] truncate m-0">
              {{ title() }}
            </h2>
            @if (subtitle()) {
              <p class="text-xs text-muted truncate mt-0.5 m-0">
                {{ subtitle() }}
              </p>
            }
          </div>
          <div class="flex items-center gap-2">
            <ng-content select="[headerActions]" />
            <app-sf-tooltip content="ปิด" position="BottomCenter">
              <button
                ejs-button
                cssClass="e-flat e-round e-small"
                iconCss="e-icons e-close"
                type="button"
                aria-label="ปิด"
                (click)="close.emit()"
              ></button>
            </app-sf-tooltip>
          </div>
        </div>

        <!-- Body -->
        <div class="flex-1 overflow-y-auto px-6 py-5">
          <ng-content />
        </div>

        <!-- Footer -->
        <div class="px-6 py-4 border-t border-[color:var(--border)] bg-slate-50/30 dark:bg-slate-900/30 flex items-center justify-end gap-2">
          <ng-content select="[footer]" />
        </div>
      </aside>
    }
  `,
  styles: [`
    :host {
      display: contents;
    }
  `],
})
export class DetailDrawerComponent {
  readonly open = input<boolean>(false);
  readonly title = input<string>('รายละเอียด');
  readonly subtitle = input<string>('');
  readonly width = input<string>('580px');

  readonly close = output<void>();

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.open()) {
      this.close.emit();
    }
  }
}
