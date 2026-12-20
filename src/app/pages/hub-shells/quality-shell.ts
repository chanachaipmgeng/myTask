import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import { filter, map, startWith } from 'rxjs';
import { effectiveRole } from '../../core/admin-settings';

@Component({
  selector: 'app-quality-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, TabScrollerDirective],
  templateUrl: './hub-shell.html',
  styleUrl: './hub-shell.scss',
})
export class QualityShell {
  private readonly router = inject(Router);
  protected readonly basePath = '/quality';
  protected readonly heading = computed(() =>
    effectiveRole() === 'member' ? 'คะแนน & วิเคราะห์ของฉัน' : 'คะแนน & วิเคราะห์',
  );
  protected readonly tabs = computed((): { text: string; path: string; icon: string }[] => []);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  /**
   * Pages under /quality belong to three sidebar hubs (scores, data checks, analysis), so the app bar
   * draws the tabs of the hub the page is in; this shell draws none.
   */
  protected readonly showTabs = computed(() => false);

  protected readonly activePath = computed(() => '');

  constructor() {
    /** Members cannot open the lead-only QA audit tab: send them back to their score table. */
    effect(() => {
      const role = effectiveRole();
      const path = this.url().split('?')[0] ?? '';
      if (role === 'member' && path.startsWith('/quality/audit')) {
        void this.router.navigate(['/quality/tickets'], {
          queryParamsHandling: 'preserve',
          replaceUrl: true,
        });
      }
    });
  }

  protected tabLink(path: string): string[] {
    return [this.basePath, path];
  }
}
