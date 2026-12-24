import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  TemplateRef,
  ViewChild,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { AnimationSettingsModel, BeforeCloseEventArgs, DialogComponent, DialogModule } from '@syncfusion/ej2-angular-popups';
import type { DialogModel } from '@syncfusion/ej2-popups';
import { ViewportService } from '../../../core/viewport.service';
import { sfOption, watchSfOptions } from '../sf-options';

const DIALOG_BOUND = [
  'id',
  'header',
  'width',
  'height',
  'minHeight',
  'visible',
  'isModal',
  'showCloseIcon',
  'allowDragging',
  'enableResize',
  'closeOnEscape',
  'animationSettings',
  'cssClass',
  'animationEffect',
  'fullscreenOnMobile',
] as const;

/**
 * Adapted from the enterprise-shell dialog. Pages still bind `visible`, `title`,
 * `isModal`, `[sf-dialog-footer]`, and `(opened)`. Esc stays guarded while a
 * dropdown or date picker popup is open. Mobile width stays `calc(100vw - 16px)`.
 */
export interface SfDialogOptions extends Partial<DialogModel> {
  width?: string;
  height?: string;
  minHeight?: string;
  isModal?: boolean;
  showCloseIcon?: boolean;
  allowDragging?: boolean;
  enableResize?: boolean;
  closeOnEscape?: boolean;
  animationEffect?: 'Fade' | 'Zoom' | 'None';
  cssClass?: string;
  /** Mobile width becomes 100% instead of the 16px inset. Off by default. */
  fullscreenOnMobile?: boolean;
}

@Component({
  selector: 'app-sf-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `id` is passed on to <ejs-dialog>; drop it from this host so the page has no duplicate ids.
  host: { '[attr.id]': 'null' },
  imports: [NgTemplateOutlet, DialogModule],
  template: `
    <ejs-dialog
      #dlg
      [id]="id()"
      [header]="resolvedHeader()"
      [width]="resolvedWidth()"
      [height]="resolvedHeight()"
      [minHeight]="sfOption(options(), 'minHeight', '')"
      [visible]="sfOption(options(), 'visible', visible())"
      [isModal]="sfOption(options(), 'isModal', isModal())"
      [showCloseIcon]="sfOption(options(), 'showCloseIcon', showCloseIcon())"
      [allowDragging]="sfOption(options(), 'allowDragging', allowDragging())"
      [enableResize]="sfOption(options(), 'enableResize', enableResize())"
      [closeOnEscape]="sfOption(options(), 'closeOnEscape', true)"
      [animationSettings]="animationSettings()"
      [cssClass]="resolvedCssClass()"
      (open)="onOpen()"
      (beforeClose)="onBeforeClose($event)"
      (close)="closed.emit()"
    >
      <ng-template #content>
        <ng-content />
      </ng-template>
      @if (hasFooter()) {
        <ng-template #footerTemplate>
          <div class="app-modal__footer">
            @if (activeFooter(); as footerTpl) {
              <ng-container *ngTemplateOutlet="footerTpl"></ng-container>
            }
            <ng-content select="[sf-dialog-footer]" />
          </div>
        </ng-template>
      }
    </ejs-dialog>
  `,
})
export class SfDialogComponent implements OnDestroy {
  private readonly viewport = inject(ViewportService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly dialogRef = viewChild<DialogComponent>('dlg');
  @ViewChild('dlg') private dlg?: DialogComponent;
  protected readonly sfOption = sfOption;

  constructor() {
    watchSfOptions(this.dialogRef, this.options, DIALOG_BOUND);
  }

  readonly id = input<string>('');
  readonly header = input<string>('');
  readonly title = input<string>('');
  readonly width = input<string>('560px');
  readonly visible = input<boolean>(false);
  readonly isModal = input<boolean>(true);
  readonly showCloseIcon = input<boolean>(true);
  readonly allowDragging = input<boolean>(false);
  readonly enableResize = input<boolean>(false);
  readonly hasFooter = input<boolean>(true);
  /** Optional footer. When unset, `[sf-dialog-footer]` is unchanged. */
  readonly footerTemplate = input<TemplateRef<unknown> | null>(null);
  /** Cover the mobile viewport. Off keeps the 16px inset from ViewportService. */
  readonly fullscreenOnMobile = input(false);
  readonly cssClass = input<string>('');
  readonly options = input<SfDialogOptions>({});

  readonly opened = output<void>();
  readonly closed = output<void>();

  protected readonly resolvedHeader = computed(() => this.header() || this.title());

  /** Alias so the `#footerTemplate` ref does not shadow this input inside the dialog template. */
  protected readonly activeFooter = computed(() => this.footerTemplate());

  protected readonly mobileFullscreen = computed(
    () => (this.options().fullscreenOnMobile ?? this.fullscreenOnMobile()) && this.viewport.isMobile(),
  );

  protected readonly resolvedWidth = computed(() => {
    if (this.viewport.isMobile()) {
      return this.mobileFullscreen() ? '100%' : 'calc(100vw - 16px)';
    }
    return String(sfOption(this.options(), 'width', this.width()));
  });

  protected readonly resolvedHeight = computed(() => {
    if (this.mobileFullscreen()) return '100%';
    return String(sfOption(this.options(), 'height', 'auto'));
  });

  protected readonly resolvedCssClass = computed(() => {
    const extra = sfOption(this.options(), 'cssClass', this.cssClass());
    const fullscreen = this.mobileFullscreen() ? 'app-modal-fullscreen' : '';
    return ['app-modal', extra, fullscreen].filter(Boolean).join(' ');
  });

  protected readonly animationSettings = computed<AnimationSettingsModel>(() => ({
    effect: this.options().animationEffect ?? 'Fade',
    duration: 200,
  }));

  protected onOpen(): void {
    const el = this.dlg?.element;
    if (el) {
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', String(sfOption(this.options(), 'isModal', this.isModal())));
    }
    this.opened.emit();
  }

  protected onBeforeClose(args: BeforeCloseEventArgs): void {
    const ev = args.event as KeyboardEvent | undefined;
    if (ev?.type === 'keydown' && ev.key === 'Escape') {
      const openPopup = document.querySelector('.e-ddl.e-popup-open, .e-datepicker.e-popup-open, .e-daterangepicker.e-popup-open');
      if (openPopup) {
        args.cancel = true;
      }
    }
  }

  open(): void {
    this.dlg?.show();
  }

  close(): void {
    this.dlg?.hide();
  }

  instance(): DialogComponent | undefined {
    return this.dlg;
  }

  /**
   * A dialog declared inside another dialog's content is moved out of this host by Syncfusion, so
   * Angular cannot remove it when the page closes and an empty <ejs-dialog> piles up in <body> on
   * every visit. Remove it once Angular has finished tearing the view down.
   */
  ngOnDestroy(): void {
    const el = this.dlg?.element;
    const host = this.host.nativeElement;
    if (!el) return;
    setTimeout(() => {
      if (el.isConnected && !host.contains(el)) el.remove();
    });
  }
}
