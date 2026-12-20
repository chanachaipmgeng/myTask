import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { TabScrollerDirective } from '../../shared/motion/tab-scroller.directive';
import { filter, map, startWith } from 'rxjs';
import { effectiveRole } from '../../core/admin-settings';

const ALL_QUALITY_TABS = [
  { text: 'ตารางคะแนน', path: 'tickets', icon: 'e-icons e-table', managerOnly: false },
  { text: 'ขอทบทวนคะแนน', path: 'disputes', icon: 'e-icons e-edit', managerOnly: false },
  { text: 'ตรวจข้อมูลใบงาน', path: 'data-gaps', icon: 'e-icons e-warning', managerOnly: false },
  { text: 'ตรวจคุณภาพ QA', path: 'audit', icon: 'e-icons e-check-box', managerOnly: true },
  { text: 'ตรวจสอบเวลาทำงาน', path: 'time-audit', icon: 'e-icons e-clock', managerOnly: false },
  { text: 'งาน AI & Spike', path: 'ai', icon: 'e-icons e-chart', managerOnly: false },
] as const;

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
  protected readonly tabs = computed(() =>
    effectiveRole() === 'member'
      ? ALL_QUALITY_TABS.filter((tab) => !tab.managerOnly)
      : ALL_QUALITY_TABS,
  );
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.router.url),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  /**
   * Every child of this shell is a คุณภาพ & คะแนน page, so the tab strip always shows.
   * (/insights/report and /insights/ols live outside this shell; /quality/report|ols only redirect there.)
   */
  protected readonly showTabs = computed(() => true);

  protected readonly activePath = computed(() => {
    const path = this.url().split('?')[0] ?? '';
    const list = this.tabs();
    const found = list.find(
      (tab) => path === `${this.basePath}/${tab.path}` || path.startsWith(`${this.basePath}/${tab.path}/`),
    );
    return found?.path ?? 'tickets';
  });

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
