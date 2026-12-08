import { DestroyRef, Directive, ElementRef, NgZone, OnInit, inject } from '@angular/core';

/**
 * Horizontal tab-strip helper (hub underline tabs, left sub-nav on mobile).
 * - Adds `.tab-scroller` so the global edge-fade mask in `src/styles.scss` applies.
 * - Toggles `.is-overflow-start` / `.is-overflow-end` while the strip can scroll that way.
 * - Keeps the active tab (`.is-active` / `[aria-selected="true"]`) scrolled into view
 *   whenever it changes, without moving the page vertically.
 * Runs outside NgZone; no change detection is triggered.
 */
@Directive({
  selector: '[appTabScroller]',
  standalone: true,
  host: {
    class: 'tab-scroller',
  },
})
export class TabScrollerDirective implements OnInit {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    if (typeof window === 'undefined') return;
    const el = this.host.nativeElement as HTMLElement;

    this.zone.runOutsideAngular(() => {
      let raf: number | null = null;
      let lastActive: Element | null = null;

      const updateEdges = () => {
        const max = el.scrollWidth - el.clientWidth;
        const scrollable = max > 2;
        el.classList.toggle('is-overflow-start', scrollable && el.scrollLeft > 2);
        el.classList.toggle('is-overflow-end', scrollable && el.scrollLeft < max - 2);
      };

      const revealActive = () => {
        const active = el.querySelector<HTMLElement>('.is-active, [aria-selected="true"]');
        if (!active || active === lastActive) return;
        lastActive = active;
        if (el.scrollWidth - el.clientWidth <= 2) return;
        const elRect = el.getBoundingClientRect();
        const aRect = active.getBoundingClientRect();
        const offset = aRect.left - elRect.left + el.scrollLeft;
        const target = offset - (el.clientWidth - aRect.width) / 2;
        el.scrollTo({ left: Math.max(0, target), behavior: 'auto' });
      };

      const schedule = () => {
        if (raf !== null) return;
        raf = requestAnimationFrame(() => {
          raf = null;
          revealActive();
          updateEdges();
        });
      };

      const onScroll = () => {
        if (raf !== null) return;
        raf = requestAnimationFrame(() => {
          raf = null;
          updateEdges();
        });
      };

      el.addEventListener('scroll', onScroll, { passive: true });
      const mo = new MutationObserver((records) => {
        // Ignore our own edge-class toggles on the host.
        if (records.every((r) => r.target === el && r.type === 'attributes')) return;
        schedule();
      });
      mo.observe(el, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'aria-selected'],
      });
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
        lastActive = null;
        schedule();
      }) : null;
      ro?.observe(el);
      schedule();

      this.destroyRef.onDestroy(() => {
        el.removeEventListener('scroll', onScroll);
        mo.disconnect();
        ro?.disconnect();
        if (raf !== null) cancelAnimationFrame(raf);
      });
    });
  }
}
