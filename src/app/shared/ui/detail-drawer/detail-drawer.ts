import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  inject,
  input,
  output,
} from '@angular/core';
import { SfButtonComponent } from '../../sf/sf-button/sf-button';
import { SfTooltipComponent } from '../../sf/sf-tooltip/sf-tooltip';

@Component({
  selector: 'app-detail-drawer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfButtonComponent, SfTooltipComponent],
  template: `
    @if (open()) {
      <!-- Backdrop -->
      <div
        class="fixed inset-x-0 top-[56px] bottom-0 z-[1250] bg-slate-950/60 backdrop-blur-xs transition-opacity duration-200"
        aria-hidden="true"
        (click)="close.emit()"
      ></div>

      <!-- Drawer Panel -->
      <aside
        class="fixed right-0 top-[56px] bottom-0 z-[1260] flex flex-col bg-[color:var(--surface)] border-l border-[color:var(--border)] shadow-2xl transition-transform duration-300 ease-out"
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
              <app-sf-button
                cssClass="e-flat e-round e-small"
                iconCss="e-icons e-close"
                type="button"
                aria-label="ปิด"
                (click)="close.emit()"
              ></app-sf-button>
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
  private readonly doc = inject(DOCUMENT);
  private readonly el = inject(ElementRef<HTMLElement>);

  readonly open = input<boolean>(false);
  readonly title = input<string>('รายละเอียด');
  readonly subtitle = input<string>('');
  readonly width = input<string>('580px');

  readonly close = output<void>();

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      this.doc.body.appendChild(this.el.nativeElement);
      destroyRef.onDestroy(() => {
        this.el.nativeElement.remove();
      });
    });
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.doc.querySelector('#ticket-detail-drawer.e-open')) return;
    if (this.open()) {
      this.close.emit();
    }
  }
}
