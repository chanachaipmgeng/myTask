import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { RouterLink, RouterLinkActive, type Params, type QueryParamsHandling } from '@angular/router';
import { ButtonComponent, ButtonModule, type ButtonModel } from '@syncfusion/ej2-angular-buttons';
import { sfOption, watchSfOptions } from '../sf-options';

const BUTTON_BOUND = [
  'content',
  'cssClass',
  'disabled',
  'iconCss',
  'iconPosition',
  'isPrimary',
  'variant',
  'size',
  'loading',
  'motion',
] as const;

/** Maps to classes already used in the app. No new color tokens. Includes template variants plus Scorecard teal/violet. */
export type SfButtonVariant =
  | 'primary'
  | 'success'
  | 'info'
  | 'teal'
  | 'violet'
  | 'warning'
  | 'danger'
  | 'normal'
  | 'flat'
  | 'outline'
  | 'round';
export type SfButtonType = 'button' | 'submit' | 'reset';
export type SfButtonIconPosition = 'Left' | 'Right' | 'Top' | 'Bottom';
export type SfButtonSize = 'small' | 'normal';

export interface SfButtonOptions extends Partial<ButtonModel> {
  variant?: SfButtonVariant;
  size?: SfButtonSize;
  loading?: boolean;
}

const VARIANT_CLASS: Record<SfButtonVariant, string> = {
  primary: 'e-primary',
  success: 'e-success',
  info: 'e-info',
  teal: 'e-btn-teal',
  violet: 'e-btn-violet',
  warning: 'e-warning',
  danger: 'e-danger',
  normal: '',
  flat: 'e-flat',
  outline: 'e-outline',
  round: 'e-round',
};

/**
 * Host uses display:contents so the inner button or anchor stays the flex/grid item and
 * percentage widths (w-full, login-submit) resolve against the real parent.
 * Parent encapsulated styles still match because _ngcontent-* is copied onto the control.
 * Neither href nor routerLink → <button type="button">. routerLink → <a ejs-button> with
 * RouterLink (external href is never passed through the router).
 * Adapted from the enterprise-shell button: `options` wins, size and loading fold in.
 * Pages still project labels with ng-content, navigate with routerLink/href, and keep
 * teal/violet classes. Host stays display:contents. No hover transform.
 */
@Component({
  selector: 'app-sf-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, RouterLink, RouterLinkActive],
  template: `
    <span #projected class="sf-btn-slot" hidden>
      <ng-content />
    </span>
    @if (isRouterLink()) {
      <a
        ejs-button
        [routerLink]="activeRouterLink()"
        [queryParams]="queryParams() ?? undefined"
        [queryParamsHandling]="queryParamsHandling() ?? undefined"
        [fragment]="fragment() ?? undefined"
        [routerLinkActive]="routerLinkActive() ?? ''"
        [target]="target() ?? undefined"
        [attr.rel]="resolvedRel()"
        [cssClass]="resolvedCssClass()"
        [disabled]="resolvedDisabled()"
        [iconCss]="resolvedIconCss()"
        [iconPosition]="resolvedIconPosition()"
        [isPrimary]="isPrimary()"
        [attr.title]="title() || null"
        [attr.id]="buttonId() || null"
        [attr.aria-label]="ariaLabel() || null"
        [attr.aria-busy]="resolvedLoading() ? 'true' : null"
        [attr.aria-disabled]="resolvedDisabled() ? 'true' : null"
        [attr.tabindex]="resolvedDisabled() ? -1 : null"
        (click)="onClick($event)"
        (created)="syncHost()"
      ></a>
    } @else if (isHrefLink()) {
      <a
        ejs-button
        [attr.href]="activeHref()"
        [attr.target]="target() || null"
        [attr.rel]="resolvedRel()"
        [attr.download]="download() || null"
        [cssClass]="resolvedCssClass()"
        [disabled]="resolvedDisabled()"
        [iconCss]="resolvedIconCss()"
        [iconPosition]="resolvedIconPosition()"
        [isPrimary]="isPrimary()"
        [attr.title]="title() || null"
        [attr.id]="buttonId() || null"
        [attr.aria-label]="ariaLabel() || null"
        [attr.aria-busy]="resolvedLoading() ? 'true' : null"
        [attr.aria-disabled]="resolvedDisabled() ? 'true' : null"
        [attr.tabindex]="resolvedDisabled() ? -1 : null"
        (click)="onClick($event)"
        (created)="syncHost()"
      ></a>
    } @else {
      <button
        ejs-button
        [attr.type]="type()"
        [cssClass]="resolvedCssClass()"
        [disabled]="resolvedDisabled()"
        [iconCss]="resolvedIconCss()"
        [iconPosition]="resolvedIconPosition()"
        [isPrimary]="isPrimary()"
        [attr.form]="formId() || null"
        [attr.title]="title() || null"
        [attr.id]="buttonId() || null"
        [attr.aria-label]="ariaLabel() || null"
        [attr.aria-busy]="resolvedLoading() ? 'true' : null"
        (click)="onClick($event)"
        (created)="syncHost()"
      ></button>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .sf-btn-slot {
      display: none !important;
    }
  `,
})
export class SfButtonComponent {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly buttonCmp = viewChild(ButtonComponent);
  private readonly projected = viewChild<ElementRef<HTMLElement>>('projected');
  /**
   * Parents that still import RouterLink also attach that directive to this host
   * because the attribute name is routerLink. Navigation belongs on the inner anchor.
   */
  private readonly hostRouterLink = inject(RouterLink, { optional: true, self: true });
  private mirroredClasses = new Set<string>();
  private syncing = false;
  private syncQueued = false;

  readonly cssClass = input('');
  readonly variant = input<SfButtonVariant | ''>('');
  readonly size = input<SfButtonSize>('normal');
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly loading = input(false, { transform: booleanAttribute });
  readonly type = input<SfButtonType>('button');
  readonly iconCss = input('');
  readonly iconPosition = input<SfButtonIconPosition>('Left');
  readonly isPrimary = input(false, { transform: booleanAttribute });
  /** Plain label. Leave empty to project icons and text with ng-content. */
  readonly content = input('');
  readonly ariaLabel = input('');
  readonly options = input<SfButtonOptions>({});
  readonly formId = input<string | null>(null, { alias: 'form' });
  readonly title = input<string | null>(null);
  readonly buttonId = input<string | null>(null, { alias: 'id' });
  /** In-app link. String or command array, same shapes the templates already pass. */
  readonly routerLink = input<string | any[] | null | undefined>(undefined);
  readonly queryParams = input<Params | null | undefined>(undefined);
  readonly queryParamsHandling = input<QueryParamsHandling | null | undefined>(undefined);
  readonly fragment = input<string | null | undefined>(undefined);
  readonly routerLinkActive = input<string | string[] | null | undefined>(undefined);
  /** External or download URL. Not routed. */
  readonly href = input<string | null | undefined>(undefined);
  readonly target = input<string | null | undefined>(undefined);
  readonly rel = input<string | null | undefined>(undefined);
  readonly download = input<string | null | undefined>(undefined);
  /** Optional. Native (click) on the host still runs because the inner click bubbles. */
  readonly clicked = output<MouseEvent>();

  protected readonly isRouterLink = computed(() => {
    const link = this.routerLink();
    if (Array.isArray(link)) return true;
    return typeof link === 'string' && link.length > 0;
  });

  protected readonly isHrefLink = computed(() => !this.isRouterLink() && typeof this.href() === 'string');

  protected readonly resolvedLoading = computed(() => sfOption(this.options(), 'loading', this.loading()));
  protected readonly resolvedDisabled = computed(
    () => sfOption(this.options(), 'disabled', this.disabled()) || this.resolvedLoading(),
  );
  protected readonly resolvedIconCss = computed(() =>
    this.resolvedLoading() ? 'e-icons e-spinner e-spin' : sfOption(this.options(), 'iconCss', this.iconCss()),
  );
  protected readonly resolvedIconPosition = computed(
    () => (sfOption(this.options(), 'iconPosition', this.iconPosition()) as SfButtonIconPosition) ?? 'Left',
  );

  /** Null while disabled so RouterLink's url tree is empty and the browser cannot follow it. */
  protected readonly activeRouterLink = computed(() => (this.resolvedDisabled() ? null : (this.routerLink() ?? null)));

  protected readonly activeHref = computed(() => (this.resolvedDisabled() ? null : (this.href() ?? null)));

  protected readonly resolvedRel = computed(() => {
    const explicit = this.rel()?.trim() ?? '';
    if (explicit) return explicit;
    return this.target() === '_blank' ? 'noopener' : null;
  });

  protected readonly resolvedCssClass = computed(() => {
    const variant = (sfOption(this.options(), 'variant', this.variant()) || '') as SfButtonVariant | '';
    const variantClass = variant ? VARIANT_CLASS[variant] ?? '' : '';
    const size = sfOption(this.options(), 'size', this.size());
    const sizeClass = size === 'small' ? 'e-small' : '';
    const extra = String(sfOption(this.options(), 'cssClass', this.cssClass()) ?? '').trim();
    const anchorDisabled = (this.isRouterLink() || this.isHrefLink()) && this.resolvedDisabled() ? 'e-disabled' : '';
    return [variantClass, sizeClass, extra, anchorDisabled].filter(Boolean).join(' ');
  });

  constructor() {
    watchSfOptions(this.buttonCmp, this.options, BUTTON_BOUND);
    const hostLink = this.hostRouterLink;
    if (hostLink) hostLink.onClick = () => true;

    const destroyRef = inject(DestroyRef);
    afterNextRender(() => this.syncHost());
    const observer = new MutationObserver(() => this.queueSync());
    observer.observe(this.host.nativeElement, { attributes: true });
    destroyRef.onDestroy(() => observer.disconnect());
    effect(() => {
      this.resolvedCssClass();
      this.isPrimary();
      this.buttonId();
      this.resolvedDisabled();
      const label = sfOption(this.options(), 'content', this.content());
      const cmp = this.buttonCmp();
      if (cmp && label && cmp.content !== label) cmp.content = label;
      this.queueSync();
    });
  }

  protected onClick(event: MouseEvent): void {
    if (this.resolvedDisabled() && (this.isRouterLink() || this.isHrefLink())) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    this.clicked.emit(event);
  }

  private queueSync(): void {
    if (this.syncQueued) return;
    this.syncQueued = true;
    queueMicrotask(() => {
      this.syncQueued = false;
      this.syncHost();
    });
  }

  protected syncHost(): void {
    if (this.syncing) return;
    const el = this.buttonCmp()?.element as HTMLElement | undefined;
    if (!el) return;
    const host = this.host.nativeElement;
    this.syncing = true;
    try {
      this.placeProjected(el);
      for (const attr of [...host.attributes]) {
        const name = attr.name;
        if (name.startsWith('_ngcontent-') || name.startsWith('data-')) {
          if (el.getAttribute(name) !== attr.value) el.setAttribute(name, attr.value);
        }
      }
      this.moveAriaAndRole(host, el);
      this.mirrorClasses(host, el);
      const id = this.buttonId() || host.getAttribute('id');
      if (id && el.id !== id) el.id = id;
      if (host.hasAttribute('id')) host.removeAttribute('id');
      if (this.hostRouterLink) {
        if (host.hasAttribute('href')) host.removeAttribute('href');
        if (host.hasAttribute('tabindex')) host.removeAttribute('tabindex');
      }
    } finally {
      this.syncing = false;
    }
  }

  /** One ng-content slot, then move into the real button or anchor. Multiple slots drop the label. */
  private placeProjected(el: HTMLElement): void {
    if (sfOption(this.options(), 'content', this.content())) return;
    const bucket = this.projected()?.nativeElement;
    if (!bucket || bucket.childNodes.length === 0) return;
    while (bucket.firstChild) el.appendChild(bucket.firstChild);
    const hasText = (el.textContent || '').trim().length > 0;
    const icon = el.querySelector(':scope > .e-btn-icon');
    if (!hasText || !icon) return;
    el.classList.remove('e-icon-btn');
    const pos = this.resolvedIconPosition().toLowerCase();
    icon.classList.add('e-icon-' + pos);
    if (pos === 'left' || pos === 'top') el.insertBefore(icon, el.firstChild);
  }

  private moveAriaAndRole(host: HTMLElement, el: HTMLElement): void {
    for (const attr of [...host.attributes]) {
      if (!attr.name.startsWith('aria-') && attr.name !== 'role') continue;
      if (el.getAttribute(attr.name) !== attr.value) el.setAttribute(attr.name, attr.value);
      host.removeAttribute(attr.name);
    }
  }

  private mirrorClasses(host: HTMLElement, el: HTMLElement): void {
    const keep = new Set(this.resolvedCssClass().split(/\s+/).filter(Boolean));
    if (this.isPrimary()) keep.add('e-primary');
    const next = new Set<string>();
    for (const cls of host.classList) {
      if (!cls || cls.startsWith('ng-')) continue;
      next.add(cls);
      el.classList.add(cls);
    }
    for (const cls of this.mirroredClasses) {
      if (!next.has(cls) && !keep.has(cls)) el.classList.remove(cls);
    }
    this.mirroredClasses = next;
  }
}
